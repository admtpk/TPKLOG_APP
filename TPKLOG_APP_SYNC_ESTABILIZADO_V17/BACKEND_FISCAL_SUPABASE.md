# Backend fiscal TPKLOG

Esta pasta prepara a primeira Edge Function segura para a parte fiscal.

## O que ja esta pronto

- Funcao `emitir-nfse` em `supabase/functions/emitir-nfse/index.ts`.
- O botao `Emitir NF servico` do sistema chama essa funcao.
- A funcao recebe a pre-fatura, confere secrets, procura arquivo `.pfx` no bucket privado e grava o pedido em `tpklog_fiscal_requests`.

## O que ainda falta para emissao real

Para emitir NFS-e ou CT-e de verdade, ainda precisamos preencher as regras fiscais:

- CNPJ emissor.
- Inscricao municipal.
- Regime tributario.
- CNAE.
- Codigo de servico da Prefeitura de Juiz de Fora.
- Aliquota.
- Serie/RPS.
- Padrao/API de emissao escolhido: Prefeitura/JF direto ou emissor/API.
- Layout XML e assinatura digital.

## Como publicar no Supabase

No computador com Supabase CLI instalado:

```powershell
supabase login
supabase link --project-ref celvhcfnhyjgosqburno
supabase functions deploy emitir-nfse
```

Depois, no SQL Editor do Supabase, rode novamente `supabase_schema.sql`.

## Secrets necessarios

No Dashboard do Supabase, em Edge Functions > Secrets:

```text
SERVICE_ROLE_KEY
CERT_PASSWORD
```

Opcional:

```text
CERT_BUCKET=tpklog-certificados
```

Nunca coloque a service role key nem a senha do certificado no `app.js`, no Netlify ou em qualquer arquivo publico.
