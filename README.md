# Anuncia AI

Site para criar legendas de ofertas de afiliado. Ele pode ficar hospedado no Render e funciona no celular, em outro computador ou fora de casa. A IA continua gratuita e segura no seu computador, usando o Ollama.

## Como funciona

```text
Celular ou navegador → site no Render → conexão segura do agente → Ollama no seu computador
```

O Render não acessa o computador e o Ollama não fica exposto na internet. O agente instalado neste computador abre uma conexão de saída segura para o site. Quando alguém cola um link, o agente consulta os dados públicos da oferta, gera a legenda e envia o resultado de volta ao site.

## Antes de hospedar

1. Instale o [Ollama](https://ollama.com/download) no computador que vai gerar os anúncios.
2. Baixe o modelo gratuito:

   ```powershell
   ollama pull qwen3.5:4b
   ```

3. Instale as dependências nesta pasta:

   ```powershell
   npm.cmd install
   ```

## Publicar no Render

1. Crie um repositório no GitHub e envie esta pasta inteira para ele. Não envie o arquivo `.env`.
2. No Render, escolha **New > Blueprint** e conecte o repositório. O arquivo `render.yaml` configura o serviço automaticamente.
3. Na criação, o Render pedirá dois valores:
   - `AGENT_TOKEN`: gere e guarde uma chave longa e secreta;
   - `SITE_PASSWORD`: crie uma senha para abrir o seu site.
4. Aguarde o deploy terminar e copie a URL criada, por exemplo: `https://anuncia-ai.onrender.com`.

Para gerar uma chave segura no PowerShell, use:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

O login do site será `admin` e a senha será o valor de `SITE_PASSWORD`. Você pode trocar o usuário no painel do Render, pela variável `SITE_USERNAME`.

## Conectar o computador ao site

No computador que possui o Ollama:

1. Crie uma cópia de `.env.example` com o nome `.env`:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Abra o arquivo `.env` e preencha:

   ```text
   AGENT_SERVER_URL=wss://SEU-SITE.onrender.com/ws/agent
   AGENT_TOKEN=a-mesma-chave-configurada-no-Render
   ```

   Mantenha `OLLAMA_URL` e `OLLAMA_MODEL` como estão, a menos que você tenha alterado o Ollama.

3. Deixe o agente aberto:

   ```powershell
   npm.cmd run agent
   ```

Quando aparecer **“Conectado ao site. O agente está pronto para gerar anúncios.”**, abra a URL do Render em qualquer dispositivo, faça login e use normalmente.

## Uso diário

1. Confirme que o Ollama e o agente estão em execução no computador.
2. Abra o site e cole o seu link de afiliado.
3. Clique em **Gerar anúncio**.
4. Copie a legenda ou abra diretamente no WhatsApp.

O link original é mantido na mensagem, para que o WhatsApp exiba a imagem da própria oferta.

## Importante

- O computador com o agente precisa estar ligado e com internet para o site gerar anúncios.
- O modelo `qwen3.5:4b` usa espaço em disco e a primeira geração pode demorar mais.
- Os preços, descontos e códigos só entram na legenda quando forem encontrados nos dados públicos da página. Revise antes de publicar.
- Esta primeira versão guarda pedidos apenas na memória do Render por até 30 minutos. Eles não formam um histórico permanente.
- Não compartilhe o `AGENT_TOKEN` nem o arquivo `.env`.
