# StreamTube API

Backend NestJS da plataforma StreamTube. Ele implementa autenticação, canais, upload multipart de vídeos, processamento assíncrono e entrega por URLs pré-assinadas.

## Desenvolvimento local

```powershell
Copy-Item .env.example .env
docker compose up -d
docker compose exec nestjs-api npm install
docker compose exec nestjs-api npm run migration:run
docker compose exec -d nestjs-api npm run start:dev
```

Serviços: API `http://localhost:3000`, Swagger `http://localhost:3000/api/docs` (com `SWAGGER_ENABLED=true`), Mailpit `http://localhost:8025`, MinIO `http://localhost:9001` e PostgreSQL `localhost:5432`.

## Vídeos

O endpoint `POST /videos` inicia um upload multipart em rascunho. As partes são enviadas diretamente ao MinIO pelas URLs pré-assinadas; `POST /videos/:publicId/upload/complete` enfileira o processamento. O worker consome a fila BullMQ/Redis, usa FFmpeg/FFprobe para extrair metadados e thumbnail e move o vídeo para `ready` ou `error`.

Consulte o contrato completo e os exemplos em [`api.http`](./api.http) e no Swagger.

## Validação

```bash
npm test
npm run test:e2e
npx tsc --noEmit
npx eslint "{src,apps,libs,test}/**/*.ts" --max-warnings 0
npm run build
```

Para visão completa da arquitetura e das fases, consulte o [README raiz](../README.md).
