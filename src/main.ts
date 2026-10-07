import { NestFactory } from "@nestjs/core";
import { Logger } from "@nestjs/common";
import { AppModule } from "./app.module";

async function bootstrap() {
  const logger = new Logger("WorkerBootstrap");

  const app = await NestFactory.createApplicationContext(AppModule);

  app.enableShutdownHooks();

  logger.log("🚀 Worker service started and listening for queue jobs...");
}

bootstrap();
