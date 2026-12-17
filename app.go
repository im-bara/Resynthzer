package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type App struct {
	ctx               context.Context
	selectedImage     string
	selectedMediaType string
	processMu         sync.Mutex
	processCancel     context.CancelFunc
	processDone       chan struct{}
	allowClose        bool
}

func NewApp() *App {
	return &App{}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) beforeClose(ctx context.Context) bool {
	a.processMu.Lock()
	processing := a.processCancel != nil
	allowClose := a.allowClose
	a.processMu.Unlock()
	if processing && !allowClose {
		runtime.EventsEmit(ctx, "processing-close-request")
		return true
	}
	return false
}

func (a *App) beginProcessing() context.Context {
	a.processMu.Lock()
	defer a.processMu.Unlock()
	processContext, cancel := context.WithCancel(context.Background())
	a.processCancel = cancel
	a.processDone = make(chan struct{})
	a.allowClose = false
	return processContext
}

func (a *App) endProcessing() {
	a.processMu.Lock()
	if a.processDone != nil {
		close(a.processDone)
	}
	a.processCancel = nil
	a.processDone = nil
	a.processMu.Unlock()
}

func (a *App) CancelProcessingAndExit() string {
	a.processMu.Lock()
	cancel := a.processCancel
	done := a.processDone
	a.allowClose = true
	a.processMu.Unlock()
	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
	return "OK"
}

func (a *App) OpenVideo() string {
	filePath, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Choose a video file",
		Filters: []runtime.FileFilter{
			{DisplayName: "Video (*.mp4, *.mkv, *.mov, etc.)",
				Pattern: "*.mp4;*.mkv;*.mov;*.avi;*.webm;*.flv"},
		},
	})
	if err != nil || filePath == "" {
		return "File selection cancelled."
	}
	a.selectedImage = filePath
	a.selectedMediaType = "video"
	return fmt.Sprintf("Ready: %s", filePath)
}

func (a *App) OpenImage() string {
	filePath, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Choose a photo",
		Filters: []runtime.FileFilter{
			{DisplayName: "Images (*.jpg, *.png, *.webp, etc.)",
				Pattern: "*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.tiff"},
		},
	})
	if err != nil || filePath == "" {
		return "File selection cancelled."
	}
	a.selectedImage = filePath
	a.selectedMediaType = "foto"
	return fmt.Sprintf("Ready: %s", filePath)
}

type ImagePreview struct {
	DataURL string `json:"dataURL"`
	Width   int    `json:"width"`
	Height  int    `json:"height"`
}

func (a *App) GetImagePreview() (ImagePreview, error) {
	if a.selectedImage == "" || a.selectedMediaType != "foto" {
		return ImagePreview{}, fmt.Errorf("choose a photo first")
	}

	executable, err := os.Executable()
	if err != nil {
		return ImagePreview{}, fmt.Errorf("could not determine the application location: %w", err)
	}
	ffmpegPath := filepath.Join(filepath.Dir(executable), "tools", "ffmpeg", "ffmpeg.exe")
	if _, err := os.Stat(ffmpegPath); err != nil {
		return ImagePreview{}, fmt.Errorf("FFmpeg not found: %s", ffmpegPath)
	}

	width, height := probeDimensions(context.Background(), ffmpegPath, a.selectedImage)
	if width <= 0 || height <= 0 {
		return ImagePreview{}, fmt.Errorf("could not read photo dimensions")
	}

	preview, err := cmdHide(context.Background(), ffmpegPath, "-hide_banner", "-loglevel", "error", "-i", a.selectedImage, "-frames:v", "1", "-vf", "scale=1200:1200:force_original_aspect_ratio=decrease", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1")
	if err != nil {
		return ImagePreview{}, fmt.Errorf("could not create photo preview: %w", err)
	}

	return ImagePreview{
		DataURL: "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(preview),
		Width:   width,
		Height:  height,
	}, nil
}

func (a *App) OpenAudio() string {
	filePath, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Choose an audio file",
		Filters: []runtime.FileFilter{
			{DisplayName: "Audio (*.mp3, *.wav, *.aac, etc.)",
				Pattern: "*.mp3;*.wav;*.aac;*.flac;*.ogg"},
		},
	})
	if err != nil || filePath == "" {
		return "File selection cancelled."
	}
	a.selectedImage = filePath
	a.selectedMediaType = "audio"
	return fmt.Sprintf("Ready: %s", filePath)
}

func (a *App) OpenDirectory() string {
	dirPath, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Choose output folder",
	})
	if err != nil || dirPath == "" {
		return ""
	}
	return dirPath
}
func (a *App) OpenResult(path string) string {
	if strings.TrimSpace(path) == "" {
		return "Error: output file path is empty."
	}
	cleanPath := strings.Trim(path, "\"")
	if _, err := os.Stat(cleanPath); err != nil {
		return fmt.Sprintf("Error: file not found: %s", cleanPath)
	}
	cmd := exec.Command("cmd", "/c", "start", "", cleanPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Run(); err != nil {
		return fmt.Sprintf("Error opening file: %v", err)
	}
	return "OK"
}

func (a *App) ShowInFolder(path string) string {
	if strings.TrimSpace(path) == "" {
		return "Error: output file path is empty."
	}
	cleanPath := strings.Trim(path, "\"")
	fileInfo, err := os.Stat(cleanPath)
	if err != nil {
		return fmt.Sprintf("Error: file not found: %s", cleanPath)
	}

	args := []string{cleanPath}
	if !fileInfo.IsDir() {
		args = []string{"/select,", cleanPath}
	}
	cmd := exec.Command("explorer.exe", args...)
	if err := cmd.Start(); err != nil {
		return fmt.Sprintf("Error opening folder: %v", err)
	}
	return "OK"
}

type ProcessOptions struct {
	MediaType    string `json:"mediaType"`
	Mode         string `json:"mode"`
	Value        string `json:"value"`
	OutputDir    string `json:"outputDir"`
	VramMode     string `json:"vramMode"`
	Engine       string `json:"engine"`
	Resolution   string `json:"resolution"`
	OutputFormat string `json:"outputFormat"`
	OutputAction string `json:"outputAction"`
	CropX        int    `json:"cropX"`
	CropY        int    `json:"cropY"`
	CropWidth    int    `json:"cropWidth"`
	CropHeight   int    `json:"cropHeight"`
}

const maxMediaSize = 4 * 1024 * 1024 * 1024

func validateCropRect(x, y, width, height, sourceWidth, sourceHeight int) error {
	if sourceWidth <= 0 || sourceHeight <= 0 || x < 0 || y < 0 || width <= 0 || height <= 0 {
		return fmt.Errorf("invalid crop area")
	}
	if x >= sourceWidth || y >= sourceHeight || width > sourceWidth-x || height > sourceHeight-y {
		return fmt.Errorf("crop area is outside the photo bounds")
	}
	return nil
}

func isInsufficientVRAM(output []byte) bool {
	log := strings.ToLower(string(output))
	for _, signature := range []string{
		"vk_error_out_of_device_memory",
		"out of device memory",
		"vkallocatememory failed",
		"failed to allocate gpu memory",
	} {
		if strings.Contains(log, signature) {
			return true
		}
	}
	return false
}

func uniqueOutputPath(outDir, baseName, suffix, extension string) string {
	outputPath := filepath.Join(outDir, fmt.Sprintf("%s_RESYNTHZER_%s.%s", baseName, suffix, extension))
	if _, err := os.Stat(outputPath); os.IsNotExist(err) {
		return outputPath
	}

	for index := 1; ; index++ {
		outputPath = filepath.Join(outDir, fmt.Sprintf("%s_RESYNTHZER_%s_%d.%s", baseName, suffix, index, extension))
		if _, err := os.Stat(outputPath); os.IsNotExist(err) {
			return outputPath
		}
	}
}

func requestedOutputPath(outDir, baseName, suffix, extension, action string) (string, bool) {
	outputPath := filepath.Join(outDir, fmt.Sprintf("%s_RESYNTHZER_%s.%s", baseName, suffix, extension))
	if action == "copy" {
		return uniqueOutputPath(outDir, baseName, suffix, extension), true
	}
	if action != "replace" {
		if _, err := os.Stat(outputPath); err == nil {
			return outputPath, false
		}
	}
	return outputPath, true
}

func (a *App) emitProgress(percent int, label string) {
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "media-progress", map[string]interface{}{
			"percent": percent,
			"label":   label,
		})
	}
}

func (a *App) emitVRAMFallbackNotice() {
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "media-fallback")
	}
}

func probeDuration(processContext context.Context, ffmpegPath, inputPath string) float64 {
	cmd := exec.CommandContext(processContext, ffmpegPath, "-hide_banner", "-i", inputPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	output, _ := cmd.CombinedOutput()

	durationPattern := regexp.MustCompile(`Duration: (\d+):(\d+):(\d+(?:\.\d+)?)`)
	matches := durationPattern.FindStringSubmatch(string(output))
	if len(matches) != 4 {
		return 0
	}
	hours, _ := strconv.ParseFloat(matches[1], 64)
	minutes, _ := strconv.ParseFloat(matches[2], 64)
	seconds, _ := strconv.ParseFloat(matches[3], 64)
	return hours*3600 + minutes*60 + seconds
}

func probeFrameRate(processContext context.Context, ffmpegPath, inputPath string) float64 {
	cmd := exec.CommandContext(processContext, ffmpegPath, "-hide_banner", "-i", inputPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	output, _ := cmd.CombinedOutput()

	frameRatePattern := regexp.MustCompile(`,\s*(\d+(?:\.\d+)?)\s*fps`)
	matches := frameRatePattern.FindStringSubmatch(string(output))
	if len(matches) != 2 {
		return 24
	}
	frameRate, err := strconv.ParseFloat(matches[1], 64)
	if err != nil || frameRate <= 0 {
		return 24
	}
	return frameRate
}

func probeDimensions(processContext context.Context, ffmpegPath, inputPath string) (int, int) {
	cmd := exec.CommandContext(processContext, ffmpegPath, "-hide_banner", "-i", inputPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	output, _ := cmd.CombinedOutput()
	dimensionsPattern := regexp.MustCompile(`,\s*(\d+)x(\d+)(?:\s|,|\[)`)
	matches := dimensionsPattern.FindStringSubmatch(string(output))
	if len(matches) != 3 {
		return 0, 0
	}
	width, _ := strconv.Atoi(matches[1])
	height, _ := strconv.Atoi(matches[2])
	return width, height
}

func (a *App) runFFmpegWithProgress(processContext context.Context, ffmpegPath string, args []string, duration float64, startPercent, endPercent int, label string) ([]byte, error) {
	args = append([]string{"-progress", "pipe:1", "-nostats"}, args...)
	command := exec.CommandContext(processContext, ffmpegPath, args...)
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	progressOutput, err := command.StdoutPipe()
	if err != nil {
		return nil, err
	}
	var errorOutput bytes.Buffer
	command.Stderr = &errorOutput
	if err := command.Start(); err != nil {
		return nil, err
	}

	scanner := bufio.NewScanner(progressOutput)
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "out_time_us=") || duration <= 0 {
			continue
		}
		microseconds, parseErr := strconv.ParseFloat(strings.TrimPrefix(line, "out_time_us="), 64)
		if parseErr != nil {
			continue
		}
		progress := float64(startPercent) + (microseconds/(duration*1000000))*float64(endPercent-startPercent)
		if progress > float64(endPercent) {
			progress = float64(endPercent)
		}
		a.emitProgress(int(progress), label)
	}

	waitErr := command.Wait()
	if waitErr != nil {
		return errorOutput.Bytes(), waitErr
	}
	a.emitProgress(endPercent, label)
	return errorOutput.Bytes(), nil
}

func (a *App) upscaleVideoWithFFmpeg(processContext context.Context, ffmpegPath, inputPath, outPath, resolution string, duration float64, startPercent int) ([]byte, error) {
	scaleFilter := fmt.Sprintf("scale=trunc(iw*%s/2)*2:trunc(ih*%s/2)*2:flags=lanczos", resolution, resolution)
	args := []string{"-hide_banner", "-y", "-i", inputPath, "-map", "0:v:0", "-map", "0:a?", "-vf", scaleFilter, "-c:v", "libsvtav1", "-preset", "5", "-crf", "18", "-c:a", "aac", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath}
	return a.runFFmpegWithProgress(processContext, ffmpegPath, args, duration, startPercent, 100, "Upscaling with FFmpeg")
}

func upscaleImageWithFFmpeg(processContext context.Context, ffmpegPath, inputPath, outPath, resolution, outputFormat string) ([]byte, error) {
	scaleFilter := fmt.Sprintf("scale=trunc(iw*%s/2)*2:trunc(ih*%s/2)*2:flags=lanczos", resolution, resolution)
	codec := map[string]string{"png": "png", "jpg": "mjpeg", "webp": "libwebp"}[outputFormat]
	return cmdHide(processContext, ffmpegPath, "-hide_banner", "-y", "-i", inputPath, "-vf", scaleFilter, "-frames:v", "1", "-c:v", codec, "-update", "1", outPath)
}

func (a *App) ProcessMedia(opts ProcessOptions) string {
	processContext := a.beginProcessing()
	defer a.endProcessing()
	a.emitProgress(0, "Checking media")
	if a.selectedImage == "" {
		a.emitProgress(0, "Processing failed")
		return "Error: choose a file first."
	}
	keepSelected := false
	defer func() {
		if !keepSelected {
			a.selectedImage = ""
			a.selectedMediaType = ""
		}
	}()
	if a.selectedMediaType != opts.MediaType {
		a.emitProgress(0, "Processing failed")
		selectedType := a.selectedMediaType
		if selectedType == "foto" {
			selectedType = "photo"
		}
		requestedType := opts.MediaType
		if requestedType == "foto" {
			requestedType = "photo"
		}
		return fmt.Sprintf("Error: the selected media is %s, not %s. Choose a file that matches the active tab.", selectedType, requestedType)
	}

	mediaInfo, err := os.Stat(a.selectedImage)
	if err != nil {
		a.emitProgress(0, "Processing failed")
		return fmt.Sprintf("Error reading file: %v", err)
	}
	if mediaInfo.Size() > maxMediaSize {
		a.emitProgress(0, "Processing failed")
		return "Error: media exceeds the 4 GB size limit. Choose a smaller file."
	}

	ex, err := os.Executable()
	if err != nil {
		a.emitProgress(0, "Processing failed")
		return fmt.Sprintf("Error determining the application location: %v", err)
	}
	exPath := filepath.Dir(ex)
	outDir := opts.OutputDir
	if outDir == "" {
		outDir = filepath.Join(exPath, "Output")
	}
	if err := os.MkdirAll(outDir, os.ModePerm); err != nil {
		a.emitProgress(0, "Processing failed")
		return fmt.Sprintf("Error creating output folder: %v", err)
	}

	ffmpegPath := filepath.Join(exPath, "tools", "ffmpeg", "ffmpeg.exe")
	esrganPath := filepath.Join(exPath, "tools", "realesrgan", "realesrgan.exe")
	modelDir := filepath.Join(exPath, "tools", "realesrgan", "models")
	if _, err := os.Stat(ffmpegPath); err != nil {
		a.emitProgress(0, "Processing failed")
		return fmt.Sprintf("Error: FFmpeg not found: %s", ffmpegPath)
	}
	ext := filepath.Ext(a.selectedImage)
	baseName := strings.TrimSuffix(filepath.Base(a.selectedImage), ext)
	outPath := ""

	var cmdErr error
	var outLog []byte

	tileSize := "256"
	if opts.VramMode == "minimum" {
		tileSize = "32"
	}
	if opts.VramMode == "potato" {
		tileSize = "64"
	}
	if opts.VramMode == "gaming" {
		tileSize = "128"
	}
	if opts.VramMode == "high" {
		tileSize = "256"
	}
	if opts.VramMode == "beast" {
		tileSize = "512"
	}

	if opts.Engine == "" {
		opts.Engine = "realesrgan"
	}
	if opts.Engine != "ffmpeg" && opts.Engine != "realesrgan" {
		opts.Engine = "realesrgan"
	}
	if opts.Mode == "upscale" && opts.Engine == "realesrgan" {
		if _, err := os.Stat(esrganPath); err != nil {
			a.emitProgress(0, "Processing failed")
			return fmt.Sprintf("Error: Real-ESRGAN not found: %s", esrganPath)
		}
	}
	if opts.Resolution != "1.5" && opts.Resolution != "2" && opts.Resolution != "3" && opts.Resolution != "4" {
		opts.Resolution = "2"
	}
	if opts.MediaType == "video" && opts.Mode == "upscale" && opts.Engine == "realesrgan" && opts.Resolution == "1.5" {
		a.emitProgress(0, "Processing failed")
		return "Error: Real-ESRGAN for video supports 2×, 3×, or 4× upscaling. Choose FFmpeg for 1.5×."
	}
	if opts.OutputFormat != "png" && opts.OutputFormat != "jpg" && opts.OutputFormat != "webp" {
		opts.OutputFormat = "png"
	}
	a.emitProgress(10, "Preparing encoder")
	inputDuration := probeDuration(processContext, ffmpegPath, a.selectedImage)
	inputFrameRate := 24.0
	if opts.MediaType == "video" && opts.Mode == "upscale" && opts.Engine == "realesrgan" {
		inputFrameRate = probeFrameRate(processContext, ffmpegPath, a.selectedImage)
	}
	resolveOutputPath := func(suffix, extension string) string {
		outputPath, available := requestedOutputPath(outDir, baseName, suffix, extension, opts.OutputAction)
		if !available {
			keepSelected = true
			return "OUTPUT_CONFLICT:" + outputPath
		}
		return outputPath
	}

	if opts.MediaType == "foto" && opts.Mode == "crop" {
		inputWidth, inputHeight := probeDimensions(processContext, ffmpegPath, a.selectedImage)
		if err := validateCropRect(opts.CropX, opts.CropY, opts.CropWidth, opts.CropHeight, inputWidth, inputHeight); err != nil {
			a.emitProgress(0, "Processing failed")
			return fmt.Sprintf("Error: %v", err)
		}
		outPath = resolveOutputPath("CROPPED", opts.OutputFormat)
		if strings.HasPrefix(outPath, "OUTPUT_CONFLICT:") {
			return outPath
		}
		a.emitProgress(20, "Cropping image")
		codec := map[string]string{"png": "png", "jpg": "mjpeg", "webp": "libwebp"}[opts.OutputFormat]
		outLog, cmdErr = cmdHide(processContext, ffmpegPath, "-hide_banner", "-y", "-i", a.selectedImage, "-vf", fmt.Sprintf("crop=%d:%d:%d:%d", opts.CropWidth, opts.CropHeight, opts.CropX, opts.CropY), "-frames:v", "1", "-c:v", codec, "-update", "1", outPath)
	} else if opts.MediaType == "foto" && opts.Mode == "upscale" {
		outPath = resolveOutputPath("UPSCALED_"+opts.Resolution+"x", opts.OutputFormat)
		if strings.HasPrefix(outPath, "OUTPUT_CONFLICT:") {
			return outPath
		}
		a.emitProgress(20, "Upscaling image")
		if opts.Engine == "ffmpeg" {
			outLog, cmdErr = upscaleImageWithFFmpeg(processContext, ffmpegPath, a.selectedImage, outPath, opts.Resolution, opts.OutputFormat)
		} else {
			outLog, cmdErr = cmdHideDir(processContext, esrganPath, filepath.Dir(esrganPath), "-i", a.selectedImage, "-o", outPath, "-m", modelDir, "-s", opts.Resolution, "-t", tileSize, "-f", opts.OutputFormat)
			if cmdErr != nil && isInsufficientVRAM(outLog) {
				a.emitVRAMFallbackNotice()
				a.emitProgress(30, "Falling back to CPU")
				outLog, cmdErr = upscaleImageWithFFmpeg(processContext, ffmpegPath, a.selectedImage, outPath, opts.Resolution, opts.OutputFormat)
			}
		}
		if cmdErr == nil {
			inputWidth, inputHeight := probeDimensions(processContext, ffmpegPath, a.selectedImage)
			outputWidth, outputHeight := probeDimensions(processContext, ffmpegPath, outPath)
			if inputWidth == 0 || inputHeight == 0 || outputWidth <= inputWidth || outputHeight <= inputHeight {
				cmdErr = fmt.Errorf("upscaling failed: %dx%d to %dx%d", inputWidth, inputHeight, outputWidth, outputHeight)
			}
		}

	} else if opts.MediaType == "foto" && opts.Mode == "compress" {
		outPath = resolveOutputPath("COMPRESSED_"+opts.Value+"quality", opts.OutputFormat)
		if strings.HasPrefix(outPath, "OUTPUT_CONFLICT:") {
			return outPath
		}
		a.emitProgress(20, "Compressing image")
		codecArgs := []string{"-q:v", opts.Value}
		if opts.OutputFormat == "webp" {
			codecArgs = []string{"-c:v", "libwebp", "-quality", opts.Value}
		} else if opts.OutputFormat == "png" {
			codecArgs = []string{"-c:v", "png"}
		}
		outLog, cmdErr = cmdHide(processContext, ffmpegPath, append([]string{"-hide_banner", "-y", "-i", a.selectedImage}, append(codecArgs, outPath)...)...)
	} else if opts.MediaType == "video" && opts.Mode == "compress" {
		outPath = resolveOutputPath("COMPRESSED_"+opts.Value+"crf", "mp4")
		if strings.HasPrefix(outPath, "OUTPUT_CONFLICT:") {
			return outPath
		}
		a.emitProgress(20, "Compressing video")
		outLog, cmdErr = a.runFFmpegWithProgress(processContext, ffmpegPath, []string{"-hide_banner", "-y", "-i", a.selectedImage, "-c:v", "libsvtav1", "-preset", "5", "-crf", opts.Value, outPath}, inputDuration, 20, 100, "Compressing video")

	} else if opts.MediaType == "video" && opts.Mode == "upscale" && opts.Engine == "ffmpeg" {
		a.emitProgress(20, "Upscaling with FFmpeg")
		outPath = resolveOutputPath("UPSCALED_"+opts.Resolution+"x", "mp4")
		if strings.HasPrefix(outPath, "OUTPUT_CONFLICT:") {
			return outPath
		}
		outLog, cmdErr = a.upscaleVideoWithFFmpeg(processContext, ffmpegPath, a.selectedImage, outPath, opts.Resolution, inputDuration, 20)

	} else if opts.MediaType == "audio" && opts.Mode == "compress" {
		outPath = resolveOutputPath("COMPRESSED_"+opts.Value+"kbps", "mp3")
		if strings.HasPrefix(outPath, "OUTPUT_CONFLICT:") {
			return outPath
		}

		bitrate := fmt.Sprintf("%vk", opts.Value)

		outLog, cmdErr = cmdHide(processContext, ffmpegPath, "-hide_banner", "-y", "-i", a.selectedImage, "-b:a", bitrate, outPath)
	} else if opts.MediaType == "video" && opts.Mode == "upscale" && opts.Engine == "realesrgan" {
		videoModel := "realesr-animevideov3-x" + opts.Resolution

		tempIn := filepath.Join(outDir, "temp_in")
		tempOut := filepath.Join(outDir, "temp_out")
		os.MkdirAll(tempIn, os.ModePerm)
		os.MkdirAll(tempOut, os.ModePerm)

		outPath = resolveOutputPath("UPSCALED_"+opts.Resolution+"x", "mp4")
		if strings.HasPrefix(outPath, "OUTPUT_CONFLICT:") {
			return outPath
		}
		audioPath := filepath.Join(outDir, "temp_audio.aac")

		_, audioErr := cmdHide(processContext, ffmpegPath, "-hide_banner", "-y", "-i", a.selectedImage, "-vn", "-acodec", "copy", audioPath)
		if audioErr != nil {
			os.Remove(audioPath)
		}

		framePattern := filepath.Join(tempIn, "frame_%08d.jpg")
		a.emitProgress(20, "Extracting video frames")
		outLog, cmdErr = cmdHide(processContext, ffmpegPath, "-hide_banner", "-y", "-i", a.selectedImage, "-vsync", "0", "-qscale:v", "2", framePattern)

		if cmdErr == nil {
			a.emitProgress(45, "Upscaling video frames")
			outLog, cmdErr = cmdHideDir(processContext, esrganPath, filepath.Dir(esrganPath), "-i", tempIn, "-o", tempOut, "-m", modelDir, "-n", videoModel, "-s", opts.Resolution, "-t", tileSize, "-f", "jpg")
		}

		if cmdErr != nil && isInsufficientVRAM(outLog) {
			a.emitVRAMFallbackNotice()
			os.RemoveAll(tempIn)
			os.RemoveAll(tempOut)
			os.Remove(audioPath)
			a.emitProgress(45, "Falling back to CPU")
			outLog, cmdErr = a.upscaleVideoWithFFmpeg(processContext, ffmpegPath, a.selectedImage, outPath, opts.Resolution, inputDuration, 45)
		} else if cmdErr == nil {
			a.emitProgress(75, "Encoding final video")
			upFramePattern := filepath.Join(tempOut, "frame_%08d.jpg")
			frameRate := strconv.FormatFloat(inputFrameRate, 'f', -1, 64)
			if _, statErr := os.Stat(audioPath); statErr == nil {
				outLog, cmdErr = a.runFFmpegWithProgress(processContext, ffmpegPath, []string{"-hide_banner", "-y", "-framerate", frameRate, "-i", upFramePattern, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libsvtav1", "-preset", "5", "-crf", "18", "-c:a", "aac", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath}, inputDuration, 75, 100, "Encoding final video")
			} else {
				outLog, cmdErr = a.runFFmpegWithProgress(processContext, ffmpegPath, []string{"-hide_banner", "-y", "-framerate", frameRate, "-i", upFramePattern, "-map", "0:v:0", "-c:v", "libsvtav1", "-preset", "5", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath}, inputDuration, 75, 100, "Encoding final video")
			}
		}

		os.RemoveAll(tempIn)
		os.RemoveAll(tempOut)
		os.Remove(audioPath)

	} else {
		a.emitProgress(0, "Processing failed")
		return fmt.Sprintf("Error: %s for %s is not available yet.", strings.ToUpper(opts.Mode), strings.ToUpper(opts.MediaType))
	}

	if cmdErr != nil {
		a.emitProgress(0, "Processing failed")
		lines := strings.Split(string(outLog), "\n")

		startIdx := len(lines) - 10
		if startIdx < 0 {
			startIdx = 0
		}
		shortLog := strings.Join(lines[startIdx:], "\n")

		return fmt.Sprintf("Error processing media:\n%s\n\nSystem error: %v", shortLog, cmdErr)
	}

	a.emitProgress(100, "Complete")
	return fmt.Sprintf("SUCCESS! Output saved to:\n%s", outPath)
}

func cmdHide(processContext context.Context, path string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(processContext, path, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.CombinedOutput()
}

func cmdHideDir(processContext context.Context, path, dir string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(processContext, path, args...)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.CombinedOutput()
}
