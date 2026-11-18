import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { RagModule } from './rag.module';

async function bootstrap() {
  const logger = new Logger('WorkerBootstrap');

  const app = await NestFactory.createApplicationContext(RagModule);

  app.enableShutdownHooks();

  logger.log('🚀 RAG Worker service started and listening for queue jobs...');
}

bootstrap();
