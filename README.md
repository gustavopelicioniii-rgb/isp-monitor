# 🌐 ISP Network Monitor

Sistema de monitoramento de rede para provedores de internet com notificações automáticas via WhatsApp.

## Funcionalidades

- ✅ Recebe webhooks de OLTs (Huawei, ZTE, Fiberhome, etc)
- ✅ Recebe webhooks de MikroTik (Netwatch)
- ✅ Identifica cliente por IP, MAC, Serial ou ONU ID
- ✅ Envia mensagens automáticas via WhatsApp Business API
- ✅ Notifica queda e restabelecimento
- ✅ Banco de dados SQLite para clientes
- ✅ Suporte a múltiplos formatos de webhook

## Instalação

```bash
# Entrar no diretório
cd isp-monitor

# Instalar dependências
npm install

# Configurar ambiente
cp .env.example .env

# Editar .env com suas credenciais
nano .env

# Setup banco de dados
npm run setup-db

# Iniciar servidor
npm start
```

## Configuração do .env

```env
# WhatsApp Business API
WHATSAPP_PHONE_NUMBER_ID=SEU_PHONE_NUMBER_ID
WHATSAPP_ACCESS_TOKEN=SEU_ACCESS_TOKEN

# Porta do servidor
PORT=3000
```

## Como Usar

### 1. Cadastrar Clientes

```bash
# Via API
curl -X POST http://localhost:3000/api/clients \
  -H "Content-Type: application/json" \
  -d '{
    "name": "João Silva",
    "phone": "5511999999999",
    "ip": "192.168.1.100",
    "mac": "aa:bb:cc:dd:ee:ff",
    "address": "Rua X, 123"
  }'
```

### 2. Configurar Webhooks nas OLTs/MikroTiks

#### Exemplo OLT Huawei:
```
URL: http://SEU_SERVIDOR:3000/webhook/olt
Método: POST
Formato: JSON
```

#### Exemplo MikroTik Netwatch:
```
/tool netwatch
add host=192.168.1.100 down-script="/tool fetch url=\"http://SEU_SERVIDOR:3000/webhook/mikrotik\" http-method=post http-data=\"{\\\"host\\\":\\\"192.168.1.100\\\",\\\"status\\\":\\\"down\\\"}\""
```

### 3. Formatos de Webhook Suportados

#### Formato Simples:
```json
{
  "ip": "192.168.1.100",
  "status": "down"
}
```

#### Formato OLT:
```json
{
  "ip": "192.168.1.100",
  "serial": "HWTC-123456",
  "status": "down",
  "olt_name": "OLT-HW-01",
  "alarm": "LOS"
}
```

#### Formato MikroTik:
```json
{
  "host": "192.168.1.100",
  "interface": "ether1",
  "status": "down"
}
```

## API Endpoints

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| POST | `/webhook/olt` | Webhook principal para OLTs |
| POST | `/webhook/simple` | Formato simplificado |
| POST | `/webhook/mikrotik` | Específico MikroTik |
| POST | `/api/clients` | Cadastrar cliente |
| GET | `/api/clients` | Listar clientes |
| GET | `/api/clients/:id` | Ver cliente |
| POST | `/api/send` | Enviar mensagem manual |
| GET | `/health` | Health check |

## Estrutura do Projeto

```
isp-monitor/
├── src/
│   ├── server.js          # Servidor principal
│   ├── database.js         # Banco SQLite
│   ├── whatsapp.js         # Integração WhatsApp
│   ├── identifier.js       # Identificação de clientes
│   ├── logger.js           # Sistema de logs
│   └── setup-database.js   # Setup inicial
├── database/               # Banco SQLite (criado automaticamente)
├── logs/                   # Logs (criado automaticamente)
├── webhooks/
│   └── examples/           # Exemplos de payload
├── .env.example            # Exemplo de configuração
├── package.json
└── README.md
```

## Automação com Cron

Para verificar status dos clientes periodicamente:

```bash
# Adicionar ao crontab
crontab -e

# Verificar a cada 5 minutos
*/5 * * * * curl http://localhost:3000/api/clients > /dev/null 2>&1
```

## Suporte

Precisa de ajuda? Abra uma issue ou consulte a documentação da WhatsApp Business API.

## Licença

MIT
