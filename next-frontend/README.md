# StreamTube Frontend

Frontend Next.js da plataforma StreamTube. O navegador acessa apenas os Route Handlers same-origin; eles atuam como BFF e chamam a API NestJS no servidor.

## Desenvolvimento local

```powershell
Copy-Item .env.example .env.local
docker compose up -d
docker compose exec next-frontend npm install
docker compose exec -d next-frontend npm run dev
```

Acesse `http://localhost:3001`. Para a stack local separada, mantenha `API_URL=http://host.docker.internal:3000` e defina um `SESSION_PASSWORD` com pelo menos 32 caracteres.

## Validação

```bash
npm test
npx playwright test
```

Para fluxo funcional, arquitetura e configuração da API, consulte o [README raiz](../README.md).
