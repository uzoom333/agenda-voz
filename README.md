# Agenda por voz

App de celular (abre no navegador e instala na tela inicial) onde você fala o que precisa fazer e ele cria as tarefas.

- Toque no microfone, fale, toque de novo: o áudio vira texto (Whisper) e o texto vira tarefas com data (Llama 3.3), tudo no **Workers AI**.
- Abas **Hoje** (vence hoje ou atrasado), **Abertas** e **Feitas**.
- Também aceita texto digitado.
- Custo: zero, dentro do plano gratuito da Cloudflare (Workers, D1 e Workers AI).

## Publicar pela primeira vez

```bash
npm install
npm run cf -- login                     # login separado (~/.config/wrangler-pessoal)
npm run cf -- d1 create agenda-voz      # copie o database_id para o wrangler.jsonc
npm run db:migrate
npm run cf -- secret put APP_PASSWORD   # a senha que você vai digitar no app
npm run deploy
```

O endereço sai no final do deploy (algo como `https://agenda-voz.<sua-conta>.workers.dev`).

## Instalar no celular

- **Android (Chrome):** abra o endereço, menu ⋮ → *Adicionar à tela inicial* / *Instalar app*.
- **iPhone (Safari):** abra o endereço, botão de compartilhar → *Adicionar à Tela de Início*.

## Rodar no computador

```bash
cp .dev.vars.example .dev.vars   # e troque a senha
npm run dev
```

`dev` usa `--remote` porque o Workers AI só roda na Cloudflare.
