# DonnaTicy

Projeto base derivado da estrutura da Alldav, preparado para operar como um sistema independente, com banco, ambiente e branding próprios.

## Visão geral

Esta pasta foi criada como uma cópia funcional da estrutura principal, sem manter dependências e credenciais do projeto anterior. A ideia é manter uma base sólida em Next.js + Prisma + ERP de operação, mas com o ambiente da DonnaTicy isolado.

## Estrutura principal

- `src/` — app e lógica do sistema
- `prisma/` — schema e migrações
- `scripts/` — utilitários, seed e manutenção
- `public/` — arquivos públicos
- `tests/` — testes unitários e de integração
- `print-service/` — serviço local de impressão térmica

## Ambiente

1. Copie `.env.example` para `.env.local`.
2. Ajuste as credenciais reais do banco da DonnaTicy.
3. Defina `JWT_SECRET` (32 caracteres ou mais) e `MFA_ENCRYPTION_KEY`.
4. Em produção, defina também `CRON_SECRET` (16 caracteres ou mais). Sem ele o servidor não sobe, porque a manutenção diária depende dele.
5. Não versionar o `.env.local` real.

## Conta administradora única

Somente a conta marcada como administradora principal pode entrar e operar o ERP. O administrador faz vendas, aplica descontos e realiza trocas em locais ativos. A tela **Minha Conta** permite trocar a senha e configurar o segundo fator.

A migração `20261125000200_single_admin` reconhece a conta existente quando há exatamente um superadministrador ativo. Em uma instalação nova, configure `SEED_ADMIN_EMAIL` e `SEED_ADMIN_PASSWORD` e execute `npm run users:admins` após preparar o banco. Se houver vários superadministradores legados, o mesmo comando usa `SEED_ADMIN_EMAIL` para escolher explicitamente um deles, preservando a senha, o segundo fator e o histórico. A escolha fica gravada no banco. Repetir o comando com outro e-mail não substitui o administrador.

## Comandos

```bash
npm install
npm run db:generate
npm run dev
```

## Banco

- `DATABASE_URL` para runtime
- `DIRECT_DATABASE_URL` para migrações
- nunca reutilizar o banco da Alldav em produção da DonnaTicy
- `npm run build` não aplica migrações: rode `npm run db:deploy` contra o banco antes de publicar código que dependa delas

## Arquitetura

[docs/arquitetura.md](./docs/arquitetura.md) descreve o sistema como ele está hoje. Os arquivos em `docs/architecture/` são a visão-alvo herdada da Alldav e não descrevem a implementação atual.

## Loja online

[docs/loja-online.md](./docs/loja-online.md) explica a vitrine em `/loja`, o Pix, a impressão dos pedidos e a demonstração local.

## Branding

Os valores do branding da DonnaTicy já vêm como padrão em `src/lib/brand.ts` e em `.env.example`.

## Observação importante

Este projeto ainda precisa receber os secrets reais do ambiente da DonnaTicy antes de subir em produção ou testar com dados reais.

## Homologação e regras operacionais

Consulte a [homologação de 25/11/2026](docs/homologacao-2026-11-25.md) para a configuração inicial do administrador e da cobrança, os critérios de estoque e relatórios e o ensaio da migração.

[Cancelamento, pagamento na entrega, loja única e testes no Chrome](docs/vendas-loja-unica.md)
