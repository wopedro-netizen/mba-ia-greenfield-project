import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Closes the BullMQ worker on SIGTERM, so the active job is not left locked
  app.enableShutdownHooks();
  Logger.log('Video worker is consuming the processing queue', 'Worker');
}
void bootstrap();
