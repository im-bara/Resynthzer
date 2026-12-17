export namespace main {
	
	export class ImagePreview {
	    dataURL: string;
	    width: number;
	    height: number;
	
	    static createFrom(source: any = {}) {
	        return new ImagePreview(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dataURL = source["dataURL"];
	        this.width = source["width"];
	        this.height = source["height"];
	    }
	}
	export class ProcessOptions {
	    mediaType: string;
	    mode: string;
	    value: string;
	    outputDir: string;
	    vramMode: string;
	    engine: string;
	    resolution: string;
	    outputFormat: string;
	    outputAction: string;
	    cropX: number;
	    cropY: number;
	    cropWidth: number;
	    cropHeight: number;
	
	    static createFrom(source: any = {}) {
	        return new ProcessOptions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.mediaType = source["mediaType"];
	        this.mode = source["mode"];
	        this.value = source["value"];
	        this.outputDir = source["outputDir"];
	        this.vramMode = source["vramMode"];
	        this.engine = source["engine"];
	        this.resolution = source["resolution"];
	        this.outputFormat = source["outputFormat"];
	        this.outputAction = source["outputAction"];
	        this.cropX = source["cropX"];
	        this.cropY = source["cropY"];
	        this.cropWidth = source["cropWidth"];
	        this.cropHeight = source["cropHeight"];
	    }
	}

}

