import { Test } from '@nestjs/testing';
import { VideoProcessor } from './videos/processing/video.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile with the queue consumer', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(VideoProcessor)).toBeInstanceOf(VideoProcessor);
    await module.close();
  }, 30000);
});
