import './style.css';
import './app.css';

import { CancelProcessingAndExit, GetImagePreview, OpenAudio, OpenDirectory, OpenImage, OpenResult, OpenVideo, ProcessMedia, ShowInFolder } from '../wailsjs/go/main/App';
import { EventsOn, Quit, WindowMinimise } from '../wailsjs/runtime/runtime';

const executeButtons = document.querySelectorAll('.btn-execute') as NodeListOf<HTMLButtonElement>;
const btnSelectDir = document.getElementById('btn-select-dir') as HTMLButtonElement | null;
const themeSelect = document.getElementById('setting-theme') as HTMLSelectElement | null;
const vramSelect = document.getElementById('setting-vram') as HTMLSelectElement | null;
const outputDirText = document.getElementById('output-dir-text') as HTMLParagraphElement | null;
const statusToast = document.getElementById('status-toast') as HTMLDivElement | null;
const statusTitle = document.getElementById('status-title') as HTMLElement | null;
const statusMessage = document.getElementById('status-message') as HTMLElement | null;
const statusClose = document.getElementById('status-close') as HTMLButtonElement | null;
const progressDock = document.getElementById('progress-dock') as HTMLDivElement | null;
const progressFill = document.getElementById('progress-fill') as HTMLDivElement | null;
const statusActions = document.getElementById('status-actions') as HTMLDivElement | null;
const statusOpenFile = document.getElementById('status-open-file') as HTMLButtonElement | null;
const statusShowFolder = document.getElementById('status-show-folder') as HTMLButtonElement | null;
const outputConflictModal = document.getElementById('output-conflict-modal') as HTMLDivElement | null;
const outputConflictPath = document.getElementById('output-conflict-path') as HTMLParagraphElement | null;
const outputConflictCancel = document.getElementById('output-conflict-cancel') as HTMLButtonElement | null;
const outputConflictCopy = document.getElementById('output-conflict-copy') as HTMLButtonElement | null;
const outputConflictReplace = document.getElementById('output-conflict-replace') as HTMLButtonElement | null;
const processingCloseModal = document.getElementById('processing-close-modal') as HTMLDivElement | null;
const processingCloseMinimise = document.getElementById('processing-close-minimise') as HTMLButtonElement | null;
const processingCloseExit = document.getElementById('processing-close-exit') as HTMLButtonElement | null;
const viewMainMenu = document.getElementById('view-main-menu') as HTMLDivElement | null;
const viewWorkspace = document.getElementById('view-workspace') as HTMLDivElement | null;
const menuItems = document.querySelectorAll('.menu-item');
const tabContents = document.querySelectorAll('.tab-content');
const executableTabs = ['tab-video', 'tab-foto', 'tab-audio'];
let currentOutputDir = '';
let toastTimer: number | undefined;
let isProcessing = false;
let lastOutputPath = '';
let usedVramFallback = false;
let cropSourceWidth = 0;
let cropSourceHeight = 0;
type CropRect = { x: number; y: number; width: number; height: number };
let cropSelection: CropRect | null = null;
let cropDragStart: { x: number; y: number } | null = null;
let cropDragOrigin: CropRect | null = null;
let cropDragMode: 'create' | 'move' | null = null;
let cropAspectPreset = 'freeform';
let cropAspectLabel = 'Freeform';
let centerSnapX = false;
let centerSnapY = false;
let cropImage: HTMLImageElement | null = null;

const cropCanvas = document.getElementById('crop-canvas') as HTMLCanvasElement | null;
const cropEmpty = document.getElementById('crop-empty') as HTMLParagraphElement | null;
const cropDimensions = document.getElementById('crop-dimensions') as HTMLElement | null;
const cropAspectButtons = document.querySelectorAll<HTMLButtonElement>('.crop-ratio-pill');
const cropCenterSnap = document.getElementById('crop-center-snap') as HTMLInputElement | null;
const cropAspectRatios: Record<string, number | null> = {
    freeform: null,
    '1:1': 1,
    '4:5': 4 / 5,
    '3:4': 3 / 4,
    '16:9': 16 / 9,
    '9:16': 9 / 16,
    original: null,
};

function getCropAspectRatio(): number | null {
    if (cropAspectPreset === 'original') {
        return cropSourceWidth > 0 && cropSourceHeight > 0 ? cropSourceWidth / cropSourceHeight : null;
    }
    return cropAspectRatios[cropAspectPreset] ?? null;
}

function clampCropRect(rect: CropRect): CropRect {
    if (!cropCanvas) return rect;
    const width = Math.max(0, Math.min(cropCanvas.width, rect.width));
    const height = Math.max(0, Math.min(cropCanvas.height, rect.height));
    return {
        x: Math.max(0, Math.min(cropCanvas.width - width, rect.x)),
        y: Math.max(0, Math.min(cropCanvas.height - height, rect.y)),
        width,
        height,
    };
}

function fitCropRectToAspect(rect: CropRect): CropRect {
    const aspectRatio = getCropAspectRatio();
    if (!cropCanvas || !aspectRatio || rect.width <= 0 || rect.height <= 0) return clampCropRect(rect);

    const centerX = rect.x + rect.width / 2;
    const centerY = rect.y + rect.height / 2;
    const area = rect.width * rect.height;
    let width = Math.sqrt(area * aspectRatio);
    let height = width / aspectRatio;
    const maxWidth = Math.min(cropCanvas.width, cropCanvas.height * aspectRatio);
    if (width > maxWidth) {
        width = maxWidth;
        height = width / aspectRatio;
    }
    return clampCropRect({ x: centerX - width / 2, y: centerY - height / 2, width, height });
}

function createCropRect(start: { x: number; y: number }, end: { x: number; y: number }): CropRect {
    let width = Math.abs(end.x - start.x);
    let height = Math.abs(end.y - start.y);
    const aspectRatio = getCropAspectRatio();
    if (aspectRatio && width > 0 && height > 0) {
        if (width / height > aspectRatio) {
            width = height * aspectRatio;
        } else {
            height = width / aspectRatio;
        }
    }
    return clampCropRect({
        x: end.x < start.x ? start.x - width : start.x,
        y: end.y < start.y ? start.y - height : start.y,
        width,
        height,
    });
}

function applyCenterSnap(rect: CropRect): CropRect {
    const next = clampCropRect(rect);
    centerSnapX = false;
    centerSnapY = false;
    if (!cropCanvas || !cropCenterSnap?.checked) return next;

    const bounds = cropCanvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return next;
    const thresholdX = 14 * cropCanvas.width / bounds.width;
    const thresholdY = 14 * cropCanvas.height / bounds.height;
    const centerX = next.x + next.width / 2;
    const centerY = next.y + next.height / 2;

    if (Math.abs(centerX - cropCanvas.width / 2) <= thresholdX) {
        next.x = (cropCanvas.width - next.width) / 2;
        centerSnapX = true;
    }
    if (Math.abs(centerY - cropCanvas.height / 2) <= thresholdY) {
        next.y = (cropCanvas.height - next.height) / 2;
        centerSnapY = true;
    }
    return clampCropRect(next);
}

function setCropAspectPreset(button: HTMLButtonElement) {
    const preset = button.dataset.aspect;
    if (!preset) return;
    cropAspectPreset = preset;
    cropAspectLabel = button.textContent?.trim() ?? 'Freeform';
    cropAspectButtons.forEach((aspectButton) => {
        const selected = aspectButton === button;
        aspectButton.classList.toggle('active', selected);
        aspectButton.setAttribute('aria-pressed', String(selected));
    });
    if (cropSelection) cropSelection = fitCropRectToAspect(cropSelection);
    renderCropCanvas();
}

cropAspectButtons.forEach((button) => {
    button.addEventListener('click', () => setCropAspectPreset(button));
});

cropCenterSnap?.closest('.crop-snap-control')?.classList.toggle('enabled', cropCenterSnap.checked);
cropCenterSnap?.addEventListener('change', () => {
    cropCenterSnap.closest('.crop-snap-control')?.classList.toggle('enabled', cropCenterSnap.checked);
    if (!cropCenterSnap.checked) {
        centerSnapX = false;
        centerSnapY = false;
    }
    renderCropCanvas();
});

function renderCropCanvas() {
    const canvas = cropCanvas;
    const image = cropImage;
    const context = canvas?.getContext('2d');
    if (!canvas || !image || !context) return;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (!cropSelection) return;

    context.fillStyle = 'rgba(0, 0, 0, 0.58)';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.clearRect(cropSelection.x, cropSelection.y, cropSelection.width, cropSelection.height);
    context.drawImage(image, cropSelection.x, cropSelection.y, cropSelection.width, cropSelection.height,
        cropSelection.x, cropSelection.y, cropSelection.width, cropSelection.height);
    context.strokeStyle = '#ffffff';
    context.lineWidth = Math.max(2, canvas.width / 500);
    context.strokeRect(cropSelection.x, cropSelection.y, cropSelection.width, cropSelection.height);

    if (centerSnapX || centerSnapY) {
        context.save();
        context.strokeStyle = '#00e5ff';
        context.lineWidth = Math.max(1, canvas.width / 900);
        context.setLineDash([canvas.width / 100, canvas.width / 140]);
        context.beginPath();
        if (centerSnapX) {
            context.moveTo(canvas.width / 2, 0);
            context.lineTo(canvas.width / 2, canvas.height);
        }
        if (centerSnapY) {
            context.moveTo(0, canvas.height / 2);
            context.lineTo(canvas.width, canvas.height / 2);
        }
        context.stroke();
        context.restore();
    }

    const scaleX = cropSourceWidth / canvas.width;
    const scaleY = cropSourceHeight / canvas.height;
    const outputWidth = Math.round(cropSelection.width * scaleX);
    const outputHeight = Math.round(cropSelection.height * scaleY);
    if (cropDimensions) cropDimensions.textContent = `${outputWidth} × ${outputHeight} px · ${cropAspectLabel}`;
}

function setCropPreview(dataURL: string, width: number, height: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            if (!cropCanvas) {
                reject(new Error('Crop preview is unavailable.'));
                return;
            }
            cropImage = image;
            cropSourceWidth = width;
            cropSourceHeight = height;
            cropCanvas.width = image.naturalWidth;
            cropCanvas.height = image.naturalHeight;
            cropSelection = {
                x: image.naturalWidth * 0.1,
                y: image.naturalHeight * 0.1,
                width: image.naturalWidth * 0.8,
                height: image.naturalHeight * 0.8,
            };
            cropSelection = fitCropRectToAspect(cropSelection);
            centerSnapX = false;
            centerSnapY = false;
            if (cropEmpty) cropEmpty.hidden = true;
            cropCanvas.hidden = false;
            renderCropCanvas();
            resolve();
        };
        image.onerror = () => reject(new Error('The photo preview could not be displayed.'));
        image.src = dataURL;
    });
}

function getCropPoint(event: PointerEvent): { x: number; y: number } | null {
    if (!cropCanvas) return null;
    const rect = cropCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
        x: Math.max(0, Math.min(cropCanvas.width, (event.clientX - rect.left) * cropCanvas.width / rect.width)),
        y: Math.max(0, Math.min(cropCanvas.height, (event.clientY - rect.top) * cropCanvas.height / rect.height)),
    };
}

cropCanvas?.addEventListener('pointerdown', (event) => {
    const point = getCropPoint(event);
    if (!point) return;
    cropDragStart = point;
    const isInsideSelection = cropSelection &&
        point.x >= cropSelection.x && point.x <= cropSelection.x + cropSelection.width &&
        point.y >= cropSelection.y && point.y <= cropSelection.y + cropSelection.height;
    cropDragMode = isInsideSelection && !event.shiftKey ? 'move' : 'create';
    cropDragOrigin = cropDragMode === 'move' && cropSelection ? { ...cropSelection } : null;
    if (cropDragMode === 'create') {
        cropSelection = { x: point.x, y: point.y, width: 0, height: 0 };
    }
    centerSnapX = false;
    centerSnapY = false;
    cropCanvas.setPointerCapture(event.pointerId);
});

cropCanvas?.addEventListener('pointermove', (event) => {
    if (!cropDragStart || !cropDragMode) return;
    const point = getCropPoint(event);
    if (!point) return;
    if (cropDragMode === 'create') {
        cropSelection = applyCenterSnap(createCropRect(cropDragStart, point));
    } else if (cropDragOrigin) {
        cropSelection = applyCenterSnap({
            ...cropDragOrigin,
            x: cropDragOrigin.x + point.x - cropDragStart.x,
            y: cropDragOrigin.y + point.y - cropDragStart.y,
        });
    }
    renderCropCanvas();
});

cropCanvas?.addEventListener('pointerup', () => {
    cropDragStart = null;
    cropDragOrigin = null;
    cropDragMode = null;
});

cropCanvas?.addEventListener('pointercancel', () => {
    cropDragStart = null;
    cropDragOrigin = null;
    cropDragMode = null;
});

const savedVramMode = localStorage.getItem('resynthzer-vram-mode');
if (vramSelect && savedVramMode && Array.from(vramSelect.options).some((option) => option.value === savedVramMode)) {
    vramSelect.value = savedVramMode;
}

const savedOutputDir = localStorage.getItem('resynthzer-output-dir');
if (savedOutputDir) {
    currentOutputDir = savedOutputDir;
    if (outputDirText) {
        outputDirText.textContent = `Output folder: ${savedOutputDir}`;
        outputDirText.style.color = 'var(--accent-green)';
    }
    if (btnSelectDir) btnSelectDir.textContent = 'Change folder...';
}

type ThemeMode = 'system' | 'night' | 'yami' | 'day';

function applyTheme(theme: ThemeMode) {
    document.documentElement.dataset.theme = theme;
    if (themeSelect) themeSelect.value = theme;
    localStorage.setItem('resynthzer-theme', theme);
}

function updateUpscaleEngineHints(select: HTMLSelectElement) {
    const usesAI = select.value === 'realesrgan';
    const group = select.closest('.control-group');
    group?.querySelector('.engine-ai-note')?.classList.toggle('hidden', !usesAI);
    group?.querySelector('.engine-fallback-note')?.classList.toggle('hidden', !usesAI);

    if (select.closest('#tab-video')) {
        const resolution = select.closest('.tab-content')?.querySelector<HTMLSelectElement>('.resolution-select');
        const fractionalScale = resolution?.querySelector<HTMLOptionElement>('option[value="1.5"]');
        document.getElementById('video-ai-resolution-note')?.classList.toggle('hidden', !usesAI);
        if (resolution && fractionalScale) {
            fractionalScale.disabled = usesAI;
            if (usesAI && resolution.value === '1.5') resolution.value = '2';
        }
    }
}

document.querySelectorAll<HTMLSelectElement>('.upscale-engine-select').forEach((select) => {
    updateUpscaleEngineHints(select);
    select.addEventListener('change', () => updateUpscaleEngineHints(select));
});

const savedTheme = localStorage.getItem('resynthzer-theme') as ThemeMode | null;
const initialTheme: ThemeMode = savedTheme && ['system', 'night', 'yami', 'day'].includes(savedTheme) ? savedTheme : 'system';
applyTheme(initialTheme);

themeSelect?.addEventListener('change', () => {
    applyTheme(themeSelect.value as ThemeMode);
});

vramSelect?.addEventListener('change', () => {
    localStorage.setItem('resynthzer-vram-mode', vramSelect.value);
});

EventsOn('media-progress', (progress: { percent: number; label: string }) => {
    if (!progressDock || !progressFill) return;

    const percent = Math.max(0, Math.min(100, progress.percent));
    progressFill.style.width = `${percent}%`;
    progressDock.setAttribute('aria-hidden', 'false');
    progressDock.classList.toggle('complete', percent === 100);
    progressDock.classList.add('visible');

    if (percent === 100 || progress.label === 'Processing failed') {
        window.setTimeout(() => {
            progressDock.classList.remove('visible');
            progressDock.setAttribute('aria-hidden', 'true');
        }, 900);
    }
});

function showStatus(title: string, message: string, type: 'success' | 'error' | 'working' = 'success', options?: { filePath?: string; keepVisible?: boolean }) {
    if (!statusToast || !statusTitle || !statusMessage) return;

    const hasFileAction = !!options?.filePath && !!options.filePath.trim();
    if (statusActions) {
        if (hasFileAction) {
            statusActions.hidden = false;
        } else {
            statusActions.hidden = true;
        }
    }

    lastOutputPath = hasFileAction ? (options?.filePath ?? '') : '';

    window.clearTimeout(toastTimer);
    statusTitle.textContent = title;
    statusMessage.textContent = message;
    statusToast.className = `status-toast ${type}`;
    statusToast.setAttribute('aria-hidden', 'false');

    if (type === 'error') {
        lastOutputPath = '';
        if (statusActions) statusActions.hidden = true;
    }

    if (type !== 'error' && !hasFileAction && !options?.keepVisible) {
        toastTimer = window.setTimeout(() => {
            statusToast.classList.remove('visible');
            statusToast.setAttribute('aria-hidden', 'true');
        }, 3000);
    }

    statusToast.classList.remove('visible');
    requestAnimationFrame(() => statusToast.classList.add('visible'));
}

EventsOn('media-fallback', () => {
    usedVramFallback = true;
    showStatus(
        'Insufficient VRAM',
        'Processing is continuing on the CPU with FFmpeg. AI enhancement will not be applied to this result.',
        'working',
        { keepVisible: true },
    );
});

function findVisibleControl<T extends HTMLElement>(container: HTMLElement, selector: string): T | null {
    return Array.from(container.querySelectorAll<T>(selector)).find((control) => !control.closest('.hidden')) ?? null;
}

type OutputConflictChoice = 'replace' | 'copy' | 'cancel';

function requestOutputConflictChoice(existingPath: string): Promise<OutputConflictChoice> {
    if (!outputConflictModal || !outputConflictPath || !outputConflictCancel || !outputConflictCopy || !outputConflictReplace) {
        return Promise.resolve('cancel');
    }

    outputConflictPath.textContent = existingPath;
    outputConflictModal.hidden = false;

    return new Promise((resolve) => {
        const finish = (choice: OutputConflictChoice) => {
            outputConflictModal.hidden = true;
            outputConflictCancel.removeEventListener('click', onCancel);
            outputConflictCopy.removeEventListener('click', onCopy);
            outputConflictReplace.removeEventListener('click', onReplace);
            outputConflictModal.removeEventListener('click', onBackdropClick);
            resolve(choice);
        };
        const onCancel = () => finish('cancel');
        const onCopy = () => finish('copy');
        const onReplace = () => finish('replace');
        const onBackdropClick = (event: MouseEvent) => {
            if (event.target === outputConflictModal) finish('cancel');
        };

        outputConflictCancel.addEventListener('click', onCancel);
        outputConflictCopy.addEventListener('click', onCopy);
        outputConflictReplace.addEventListener('click', onReplace);
        outputConflictModal.addEventListener('click', onBackdropClick);
        outputConflictReplace.focus();
    });
}

let closeDecisionOpen = false;

EventsOn('processing-close-request', () => {
    if (!processingCloseModal || closeDecisionOpen) return;
    closeDecisionOpen = true;
    processingCloseModal.hidden = false;
    processingCloseMinimise?.focus();
});

processingCloseMinimise?.addEventListener('click', () => {
    processingCloseModal!.hidden = true;
    closeDecisionOpen = false;
    WindowMinimise();
});

processingCloseExit?.addEventListener('click', async () => {
    processingCloseExit.disabled = true;
    await CancelProcessingAndExit();
    Quit();
});

statusClose?.addEventListener('click', () => {
    if (!statusToast) return;
    statusToast.classList.remove('visible');
    statusToast.setAttribute('aria-hidden', 'true');
});

statusOpenFile?.addEventListener('click', async () => {
    if (!lastOutputPath) return;
    const result = await OpenResult(lastOutputPath);
    if (/^(error|gagal)/i.test(result)) {
        showStatus('Could not open file', result, 'error');
        return;
    }
    statusToast?.classList.remove('visible');
    statusToast?.setAttribute('aria-hidden', 'true');
});

statusShowFolder?.addEventListener('click', async () => {
    if (!lastOutputPath) return;
    const result = await ShowInFolder(lastOutputPath);
    if (/^(error|gagal)/i.test(result)) {
        showStatus('Could not open folder', result, 'error');
        return;
    }
    statusToast?.classList.remove('visible');
    statusToast?.setAttribute('aria-hidden', 'true');
});

window.setTimeout(() => {
    viewMainMenu?.classList.add('hidden');
    viewWorkspace?.classList.remove('hidden');
}, 900);

// Removed unused legacy preview call.
// const result = await OpenImage();

function setTab(targetId: string) {
    menuItems.forEach((item) => item.classList.toggle('active', item.getAttribute('data-target') === targetId));
    tabContents.forEach((tab) => tab.classList.toggle('hidden', tab.id !== targetId));

    // Set default active button pas ganti tab
    const activeTab = document.getElementById(targetId);
    if (activeTab) {
        const defaultBtn = activeTab.querySelector('.mode-upscale') as HTMLButtonElement;
        defaultBtn?.click();
    }

    executeButtons.forEach((button) => {
        button.classList.toggle('hidden', !executableTabs.includes(targetId));
    });
}

menuItems.forEach((menu) => {
    menu.addEventListener('click', () => {
        const targetId = menu.getAttribute('data-target');
        if (targetId) {
            setTab(targetId);
        }
    });
});

if (btnSelectDir && outputDirText) {
    btnSelectDir.addEventListener('click', async () => {
        try {
            const dir = await OpenDirectory();
            if (dir) {
                currentOutputDir = dir;
                localStorage.setItem('resynthzer-output-dir', dir);
                outputDirText.textContent = `Output folder: ${dir}`;
                outputDirText.style.color = 'var(--accent-green)';
                btnSelectDir.textContent = 'Change folder...';
            }
        } catch (error) {
            console.error('Could not open folder:', error);
        }
    });
}

const dropZones = document.querySelectorAll('.drop-zone');
dropZones.forEach((zone) => {
    const dropText = zone.querySelector('.drop-text') as HTMLParagraphElement | null;
    if (dropText) zone.setAttribute('data-empty-text', dropText.textContent ?? '');

    zone.addEventListener('click', async (event: Event) => {
        event.preventDefault();

        const dropText = zone.querySelector('.drop-text') as HTMLParagraphElement | null;
        if (!dropText) return;

        const originalText = dropText.textContent ?? '';
        dropText.textContent = 'Opening file picker...';
        dropText.style.color = 'var(--text-main)';

        try {
            const tabId = zone.closest('.tab-content')?.id;
            const openFile = tabId === 'tab-video' ? OpenVideo : tabId === 'tab-audio' ? OpenAudio : OpenImage;
            const fileResult = await openFile();
            if (!fileResult || fileResult.toLowerCase().includes('cancel')) {
                dropText.textContent = originalText;
                dropText.style.color = 'var(--text-muted)';
                return;
            }

            dropText.textContent = fileResult;
            dropText.style.color = 'var(--accent-green)';
            if (tabId === 'tab-foto') {
                try {
                    const preview = await GetImagePreview();
                    await setCropPreview(preview.dataURL, preview.width, preview.height);
                } catch (error) {
                    showStatus('Photo preview failed', String(error), 'error');
                }
            }
        } catch (error) {
            dropText.textContent = 'Could not load file.';
            dropText.style.color = 'var(--accent-red)';
            console.error(error);
        }
    });
});

tabContents.forEach((tab) => {
    const modeButtons = Array.from(tab.querySelectorAll<HTMLButtonElement>('.toggle-btn'));
    if (modeButtons.length) {
        modeButtons.forEach((button) => {
            button.addEventListener('click', () => {
                const mode = button.classList.contains('mode-crop') ? 'crop' : button.classList.contains('mode-compress') ? 'compress' : 'upscale';
                modeButtons.forEach((modeButton) => modeButton.classList.toggle('active', modeButton === button));
                ['upscale', 'compress', 'crop'].forEach((panelMode) => {
                    const panel = tab.querySelector(`.panel-${panelMode}`);
                    panel?.classList.toggle('hidden', panelMode !== mode);
                });
            });
        });
    }

    const slider = tab.querySelector('.slider') as HTMLInputElement | null;
    const sliderText = tab.querySelector('.slider-val') as HTMLSpanElement | null;
    if (slider && sliderText) {
        slider.addEventListener('input', (event) => {
            const value = (event.target as HTMLInputElement).value;
            sliderText.textContent = tab.id === 'tab-video' ? `${value} (CRF)` : `${value}%`;
        });
    }
});

executeButtons.forEach((btnExecute) => {
    btnExecute.addEventListener('click', async () => {
        if (isProcessing) return;

        const activeTab = document.querySelector('.tab-content:not(.hidden)') as HTMLElement | null;
        if (!activeTab) {
            showStatus('No active tab', 'Choose a media type first.', 'error');
            return;
        }

        const originalText = btnExecute.textContent ?? 'Process media';
        isProcessing = true;
        usedVramFallback = false;
        lastOutputPath = '';
        if (statusActions) statusActions.hidden = true;
        executeButtons.forEach((button) => {
            button.disabled = true;
        });
        btnExecute.textContent = 'Processing...';

        const mediaTypeMap: Record<string, string> = {
            'tab-video': 'video',
            'tab-foto': 'foto',
            'tab-audio': 'audio',
        };
        const activeModeButton = activeTab.querySelector('.toggle-btn.active') as HTMLElement | null;
        const mode = activeModeButton?.classList.contains('mode-crop') ? 'crop' : activeModeButton?.classList.contains('mode-compress') ? 'compress' : 'upscale';
        const mediaType = mediaTypeMap[activeTab.id] ?? 'unknown';
        if (mode === 'crop' && (!cropCanvas || !cropSelection || cropSelection.width < 2 || cropSelection.height < 2)) {
            showStatus('No crop area selected', 'Drag on the photo to select the area you want to keep.', 'error');
            isProcessing = false;
            executeButtons.forEach((button) => {
                button.disabled = false;
            });
            btnExecute.textContent = originalText;
            return;
        }
        if (mode === 'crop' && cropCanvas) {
            btnExecute.textContent = 'Cropping photo...';
        }

        let val = "0";
        if (mode === 'compress') {
            const slider = activeTab.querySelector('.slider') as HTMLInputElement;
            if (slider) val = slider.value;
            const audioBitrate = activeTab.querySelector('#audio-bitrate') as HTMLSelectElement | null;
            if (audioBitrate) val = audioBitrate.value;
        }

        const vramSelect = document.getElementById('setting-vram') as HTMLSelectElement | null;
        const vramMode = vramSelect ? vramSelect.value : 'gaming';
        const engineSelect = findVisibleControl<HTMLSelectElement>(activeTab, '.engine-select');
        const engine = engineSelect ? engineSelect.value : 'realesrgan';
        const resolutionSelect = findVisibleControl<HTMLSelectElement>(activeTab, '.resolution-select');
        const resolution = resolutionSelect ? resolutionSelect.value : '2';
        const outputFormatSelect = findVisibleControl<HTMLSelectElement>(activeTab, '.output-format-select');
        const outputFormat = outputFormatSelect ? outputFormatSelect.value : '';
        const cropScaleX = cropCanvas && cropCanvas.width ? cropSourceWidth / cropCanvas.width : 1;
        const cropScaleY = cropCanvas && cropCanvas.height ? cropSourceHeight / cropCanvas.height : 1;
        const cropX = cropSelection && cropCanvas ? Math.max(0, Math.floor(cropSelection.x * cropScaleX)) : 0;
        const cropY = cropSelection && cropCanvas ? Math.max(0, Math.floor(cropSelection.y * cropScaleY)) : 0;
        const cropRight = cropSelection && cropCanvas ? Math.min(cropSourceWidth, Math.ceil((cropSelection.x + cropSelection.width) * cropScaleX)) : 0;
        const cropBottom = cropSelection && cropCanvas ? Math.min(cropSourceHeight, Math.ceil((cropSelection.y + cropSelection.height) * cropScaleY)) : 0;

        const payload = {
            mediaType: mediaType,
            mode: mode,
            value: val,
            outputDir: currentOutputDir,
            vramMode: vramMode,
            engine: engine,
            resolution: resolution,
            outputFormat: outputFormat,
            outputAction: '',
            cropX: cropX,
            cropY: cropY,
            cropWidth: Math.max(0, cropRight - cropX),
            cropHeight: Math.max(0, cropBottom - cropY),
        };

        try {
            let result = await ProcessMedia(payload);
            if (result.startsWith('OUTPUT_CONFLICT:')) {
                const existingPath = result.substring('OUTPUT_CONFLICT:'.length);
                const conflictChoice = await requestOutputConflictChoice(existingPath);
                if (conflictChoice === 'replace') {
                    payload.outputAction = 'replace';
                    result = await ProcessMedia(payload);
                } else if (conflictChoice === 'copy') {
                    payload.outputAction = 'copy';
                    result = await ProcessMedia(payload);
                } else {
                    showStatus('Processing cancelled', 'The existing output file was left unchanged.', 'error');
                    return;
                }
            }
            const failed = /^(error|gagal)/i.test(result) || result.toLowerCase().includes('error');
            if (!failed) {
                const cleanedPath = result.replace(/^SUCCESS!\s*Output\s*saved\s*to:\s*/i, '').trim();
                const title = usedVramFallback ? 'Completed with CPU fallback' : 'Processing complete';
                const message = usedVramFallback
                    ? `${cleanedPath}\n\nBecause there was not enough VRAM, this result was created on the CPU without AI enhancement.`
                    : cleanedPath;
                showStatus(title, message, 'success', { filePath: cleanedPath, keepVisible: true });
            } else {
                showStatus('Processing failed', result, 'error');
            }
        } catch (error) {
            showStatus('Application error', String(error), 'error');
        } finally {
            btnExecute.textContent = originalText;
            executeButtons.forEach((button) => {
                button.disabled = false;
            });
            dropZones.forEach((zone) => {
                const dropText = zone.querySelector('.drop-text') as HTMLParagraphElement | null;
                if (!dropText) return;
                dropText.textContent = zone.getAttribute('data-empty-text') ?? '';
                dropText.style.color = 'var(--text-muted)';
            });
            cropImage = null;
            cropSelection = null;
            cropSourceWidth = 0;
            cropSourceHeight = 0;
            if (cropCanvas) {
                cropCanvas.hidden = true;
                cropCanvas.width = 0;
                cropCanvas.height = 0;
            }
            if (cropEmpty) cropEmpty.hidden = false;
            if (cropDimensions) cropDimensions.textContent = 'No selection';
            isProcessing = false;
        }
    });
});