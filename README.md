# 🌐 ISP Network Monitor

Sistema de monitoramento de rede para provedores de internet com notificações automáticas via WhatsApp e automações anti-churn.

## Funcionalidades

### Core (Monitoramento)
- ✅ Recebe webhooks de OLTs (Huawei, ZTE, Fiberhome, etc)
- ✅ Recebe webhooks de MikroTik (Netwatch)
- ✅ Identifica cliente por IP, MAC, Serial ou ONU ID
- ✅ Envia mensagens automáticas via WhatsApp Business API
- ✅ Notifica queda e restabelecimento

### 🛡️ Automations Anti-Churn
- ✅ **Survey Pós-Outage** — Pesquisa de satisfação 30 min após rede voltar
- ✅ **Speed Monitor** — Alerta quando velocidade cai abaixo do esperado
- ✅ **Renewal Reminders** — Lembretes automáticos 30/15/7 dias antes do vencimento
- ✅ **Follow-up Suporte** — Verificação após ticket resolvido
- ✅ **Retention Alerts** — Notifica time quando cliente está insatisfeito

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

# Automations
SPEED_THRESHOLD_MBPS=10
RETENTION_TEAM_PHONE=5511999999999
CRM_WEBHOOK_URL=https://seu-crm.com/webhook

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
    "address": "Rua X, 123",
    "plan": "200MB"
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

## Automations

### 1. Survey Pós-Outage 🎯
Quando a rede volta, o sistema espera 30 minutos e envia uma pesquisa:

```
✅ Olá, João!
Sua conexão foi restabelecida.
Gostaríamos de saber: como foi sua experiência?
Responda com uma nota de 1 a 5:
1 - Péssimo
5 - Excelente
```

**Se rating ≤ 2:** Notifica automaticamente o time de retention.

### 2. Speed Monitor 📶
Registre speed tests via webhook:
```bash
curl -X POST http://localhost:3000/webhook/speed-test \
  -H "Content-Type: application/json" \
  -d '{
    "ip": "192.168.1.100",
    "speed_mbps": 8.5,
    "latency_ms": 45
  }'
```

Se a média das últimas medições ficar abaixo do threshold, alerta o cliente.

### 3. Renewal Reminders 📅
Verificar contratos vencendo:
```bash
# Verificar renewals
curl http://localhost:3000/api/renewals/check?days=30

# Enviar lembretes
curl -X POST http://localhost:3000/api/renewals/send-reminders?days=30
```

Roda automaticamente todo dia às 9h.

### 4. Follow-up Suporte 📞
Após ticket resolvido:
```bash
curl -X POST http://localhost:3000/api/followup \
  -H "Content-Type: application/json" \
  -d '{
    "ticket_id": "12345",
    "client_phone": "11999999999"
  }'
```

## API Endpoints

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| POST | `/webhook/olt` | Webhook principal para OLTs |
| POST | `/webhook/simple` | Formato simplificado |
| POST | `/webhook/mikrotik` | Específico MikroTik |
| POST | `/webhook/speed-test` | Registro de speed test |
| POST | `/webhook/survey-response` | Resposta de pesquisa |
| POST | `/api/clients` | Cadastrar cliente |
| GET | `/api/clients` | Listar clientes |
| GET | `/api/clients/:id` | Ver cliente |
| GET | `/api/renewals/check` | Verificar renovações |
| POST | `/api/renewals/send-reminders` | Enviar lembretes |
| POST | `/api/followup` | Follow-up de suporte |
| POST | `/api/send` | Enviar mensagem manual |
| GET | `/health` | Health check |

## Formatos de Webhook

### Formato Simples:
```json
{
  "ip": "192.168.1.100",
  "status": "down"
}
```

### Formato OLT:
```json
{
  "ip": "192.168.1.100",
  "serial": "HWTC-123456",
  "status": "down",
  "olt_name": "OLT-HW-01",
  "alarm": "LOS"
}
```

### Formato MikroTik:
```json
{
  "host": "192.168.1.100",
  "interface": "ether1",
  "status": "down"
}
```

### Formato Speed Test:
```json
{
  "ip": "192.168.1.100",
  "speed_mbps": 195.5,
  "latency_ms": 12
}
```

## Estrutura do Projeto

```
isp-monitor/
├── src/
│   ├── server.js          # Servidor principal
│   ├── database.js         # Banco SQLite
│   ├── whatsapp.js         # Integração WhatsApp
│   ├── identifier.js       # Identificação de clientes
│   ├── automations.js      # Automations anti-churn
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

## Cron Jobs

O sistema executa automaticamente:

| Horário | Tarefa |
|---------|--------|
| Todo dia 9h | Verificar contratos vencendo e enviar lembretes |

## Integrações

### CRM
Configure `CRM_WEBHOOK_URL` para enviar eventos de churn automaticamente.

### WhatsApp Business API
Necesstia de:
1. App Business no Meta for Developers
2. WhatsApp Business API configurada
3. Phone Number ID
4. Permanent Access Token

## Suporte

Precisa de ajuda? Abra uma issue ou consulte a documentação da WhatsApp Business API.

## Licença

MIT
