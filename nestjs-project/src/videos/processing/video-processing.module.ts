import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StorageModule } from '../../storage/storage.module';
import { Video } from '../entities/video.entity';
import { VIDEO_PROCESSING_QUEUE } from '../videos.constants';
import { MediaService } from './media.service';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

/** Consumer side of the queue. Loaded only by the worker process. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
    StorageModule,
  ],
  providers: [MediaService, VideoProcessingService, VideoProcessor],
})
export class VideoProcessingModule {}
