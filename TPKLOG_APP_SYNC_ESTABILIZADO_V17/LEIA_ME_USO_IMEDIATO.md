# TPKLOG - Uso imediato

## Abrir no computador

1. Abra a pasta do sistema.
2. Dê dois cliques em `ABRIR_SISTEMA_TPKLOG.cmd`.
3. Mantenha a janela preta aberta.
4. Use o endereço:

`http://127.0.0.1:8124/index.html`

Login gerencial inicial:

- usuário: `admin`
- senha: `1234`

## Abrir no celular

O celular precisa estar na mesma rede Wi-Fi do computador que está com a janela preta aberta.

1. No computador, descubra o IP local. Exemplo atual: `192.168.2.169`.
2. No celular, abra:

`http://IP-DO-COMPUTADOR:8124/index.html`

Exemplo:

`http://192.168.2.169:8124/index.html`

No Android, use o menu do Chrome e toque em `Adicionar à tela inicial`.

No iPhone, use o botão de compartilhar do Safari e toque em `Adicionar à Tela de Início`.

Login do motorista:

- usuário: CPF cadastrado do motorista
- senha inicial: `1234`

## Levar para outro computador

Copie a pasta inteira ou o arquivo `TPKLOG_APP_USO_IMEDIATO.zip` para o outro computador.

Depois extraia o ZIP e rode `ABRIR_SISTEMA_TPKLOG.cmd`.

Para levar os dados já importados, clique em `Baixar backup` no sistema e leve também o arquivo JSON gerado. No outro computador, abra o sistema e clique em `Importar backup`.

## Ativar modo online com Supabase

O app já está configurado para o projeto:

`https://celvhcfnhyjgosqburno.supabase.co`

Para todos usarem a mesma base, entre no Supabase, abra `SQL Editor`, cole o conteúdo do arquivo `supabase_schema.sql` e clique em `Run`.

Depois abra o sistema. No menu lateral deve aparecer `Sistema online: Online`.

Nesta primeira versão online, o Supabase sincroniza a base inteira do app em uma tabela JSON. É suficiente para iniciar uso em mais de um computador, motorista e coletor como PWA. A próxima evolução é separar em tabelas próprias de NFs, rotas, picking, usuários e anexos.

## Importante sobre NF, NFS-e, CT-e e certificados

Esta versão é PWA/local para operação imediata. Ela prepara pré-fatura, dados das NFs, rotas, canhotos, picking e comprovantes.

Emissão real de NFS-e da Prefeitura, CT-e, consulta Receita/SEFAZ e conciliação bancária exigem um backend seguro com certificado digital no servidor. O certificado PFX não deve ficar dentro de HTML/JavaScript local.
