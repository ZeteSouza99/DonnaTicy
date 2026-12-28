# Loja online

Vitrine em `/loja`, com entrega em Manaus e pagamento por Pix. Usa o estoque, os clientes e os pedidos do ERP.

## Caminho de um pedido

1. A cliente fecha a sacola. O pedido nasce `PENDING_PAYMENT`, canal `ECOMMERCE`, e reserva as peças. Não exige caixa aberto nem vendedora.
2. Ela paga pelo código Pix e toca em **Já fiz o Pix**. A ficha entra na fila (`print_jobs`) e sai na MP-4200 TH com o aviso **CONFERIR PIX**.
3. A loja confere o valor no app do banco, lê o QR Code da ficha e toca em **Pix recebido**. Só então o recebimento entra no financeiro.
4. **Peças separadas** baixa o estoque. **Saiu para entrega** e **Entregue** atualizam o link da cliente.

O Pix é estático: não há aviso automático do banco. "Já fiz o Pix" é a palavra da cliente, nunca uma confirmação.

## Prazos

Sem o aviso do Pix no tempo configurado (120 minutos por padrão), o pedido é cancelado e as peças voltam à venda. Como o cron da Vercel é diário, a expiração também roda a cada pedido novo e quando a cliente abre um pedido vencido. Com o aviso, o pedido espera a loja decidir, sem prazo.

## Publicar peças

Em **Loja online**, no ERP: envie as fotos, indique a cor de cada uma e publique. As fotos são reduzidas, cortadas em 4:5 e guardadas no banco em WebP (`product_photos`), porque o deploy não tem armazenamento de arquivos. São até 8 por peça.

A vitrine é atualizada a cada minuto; o saldo real é conferido na reserva.

## Impressora

O serviço local pergunta ao site a cada 15 segundos (`/api/print-agent/next`). A resposta vem do cache do Next enquanto a fila não muda, para não manter o banco do Neon acordado. A credencial deriva de `JWT_SECRET`: trocar esse segredo desconecta a impressora, e basta conectar de novo.

Ficha parada há mais de 5 minutos aparece em **Pendências**.

## Demonstração local

`npm run preview:loja` sobe um PostgreSQL descartável com 13 peças e abre em `http://127.0.0.1:3100/loja`. As fotos em `public/loja-demo` são CC0, do StockSnap, e não mostram os produtos da loja. A foto da capa (`public/loja-capa.webp`, de Matt Moloney, CC0) também é provisória.

## Demonstração publicada

Com `STORE_DEMO=true` no ambiente, `/loja` mostra as mesmas 13 peças de exemplo e simula a compra: depois de "Já fiz o Pix", as etapas avançam sozinhas em cerca de dois minutos. Nada lê nem grava no banco, o QR Code não é um Pix e um aviso fica no topo de todas as páginas. O ERP funciona normalmente.

Para abrir a loja de verdade, remova `STORE_DEMO` na Vercel e publique de novo.

## Publicação

1. Gerar e publicar o pacote 1.4.0 do serviço de impressão no Windows (`print-service/package-release.ps1`) e atualizar o link em Configurações → Impressão.
2. Publicar o site. O domínio `donnaticyonline.vercel.app` pertence ao mesmo projeto do ERP na Vercel; a raiz dele abre a vitrine. O ERP continua em `donnaticy.vercel.app`, o único endereço que o serviço de impressão aceita. O build de produção aplica a migração `20261228000100_online_store`, que só acrescenta tabelas e colunas.
3. No ERP: chave Pix, nome do recebedor, WhatsApp e fotos. A loja fica fechada até ser aberta em **Loja online**.
