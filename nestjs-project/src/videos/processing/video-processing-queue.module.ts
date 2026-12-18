import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import queueConfig from '../../config/queue.config';
import { VIDEO_PROCESSING_QUEUE } from '../videos.constants';
import { VideoProcessingProducer } from './video-processing.producer';

@Module({
  imports: [
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        // Fail fast while Redis is down instead of holding the HTTP request
        connection: {
          host: config.host,
          port: config.port,
          enableOfflineQueue: false,
        },
      }),
    }),
  ],
  providers: [VideoProcessingProducer],
  exports: [VideoProcessingProducer],
})
export class VideoProcessingQueueModule {}
