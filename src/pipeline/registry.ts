import { LocalRasterReliefService } from './rasterReliefService';
import { RemoteImageTo3DService } from './remoteImageTo3DService';
import { LocalSvgExtrudeService } from './svgExtrudeService';
import type { DrawingInput, DrawingTo3DPipelineService } from './types';

export class PipelineRegistry {
  private readonly services = new Map<string, DrawingTo3DPipelineService>();

  register(service: DrawingTo3DPipelineService): void {
    this.services.set(service.id, service);
  }

  get(id: string): DrawingTo3DPipelineService | undefined {
    return this.services.get(id);
  }

  list(): DrawingTo3DPipelineService[] {
    return Array.from(this.services.values());
  }

  listForInput(input: DrawingInput): DrawingTo3DPipelineService[] {
    return this.list().filter((s) => s.canHandle(input));
  }

  getDefaultForInput(input: DrawingInput): DrawingTo3DPipelineService {
    if (input.format === 'svg' || input.format === 'dxf') {
      return this.services.get('local-svg-extrude')!;
    }
    return this.services.get('local-raster-relief')!;
  }
}

export const svgExtrudeService = new LocalSvgExtrudeService();
export const rasterReliefService = new LocalRasterReliefService();
export const remoteImageTo3DService = new RemoteImageTo3DService();

export const pipelineRegistry = new PipelineRegistry();
pipelineRegistry.register(svgExtrudeService);
pipelineRegistry.register(rasterReliefService);
pipelineRegistry.register(remoteImageTo3DService);
