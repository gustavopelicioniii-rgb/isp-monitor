require('dotenv').config();
const express = require('express');
const { loadClients, findClientByIdentifier, addClient, updateClientStatus, getClientByPhone } = require('./database');
const { sendWhatsAppMessage, sendBulkWhatsAppMessage } = require('./whatsapp');
const { identifyClient, parseWebhookData } = require('./identifier');
const logger = require('./logger');

const app = express();
app.use(express.json());

// Middleware de log
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`, { body: req.body, query: req.query });
  next();
});

// ============================================
// ROTA PRINCIPAL DE WEBHOOK - OLT/MikroTik
// ============================================
app.post('/webhook/olt', async (req, res) => {
  try {
    const rawData = req.body;
    logger.info('Webhook OLT recebido', { data: rawData });
    
    // Parsear dados do webhook (suporta múltiplos formatos)
    const parsed = parseWebhookData(rawData);
    
    if (!parsed) {
      return res.status(400).json({ error: 'Formato não reconhecido' });
    }

    const { type, identifier, identifierType, details, equipment } = parsed;
    
    // Identificar cliente
    const client = findClientByIdentifier(identifier, identifierType);
    
    if (!client) {
      logger.warn('Cliente não encontrado', { identifier, identifierType });
      return res.status(404).json({ error: 'Cliente não encontrado', identifier, identifierType });
    }

    // Processar basedo no tipo de evento
    switch (type) {
      case 'DOWN':
        await handleNetworkDown(client, details, equipment);
        break;
      case 'UP':
        await handleNetworkUp(client, details, equipment);
        break;
      case 'SLOW':
        await handleNetworkSlow(client, details, equipment);
        break;
      default:
        logger.info('Tipo de evento não processado', { type });
    }

    res.json({ success: true, client: client.name, event: type });
  } catch (error) {
    logger.error('Erro no webhook OLT', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// WEBHOOK SIMPLES - só IP ou MAC
// ============================================
app.post('/webhook/simple', async (req, res) => {
  try {
    const { ip, mac, serial, status, message } = req.body;
    
    // Tentar identificar por qualquer identificador disponível
    let client = null;
    let identifierType = null;
    
    if (ip) {
      client = findClientByIdentifier(ip, 'ip');
      identifierType = 'ip';
    }
    if (!client && mac) {
      client = findClientByIdentifier(mac, 'mac');
      identifierType = 'mac';
    }
    if (!client && serial) {
      client = findClientByIdentifier(serial, 'serial');
      identifierType = 'serial';
    }
    
    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }

    if (status === 'down' || status === 'offline') {
      await handleNetworkDown(client, { message }, { type: 'unknown' });
    } else if (status === 'up' || status === 'online') {
      await handleNetworkUp(client, { message }, { type: 'unknown' });
    }

    res.json({ success: true });
  } catch (error) {
    logger.error('Erro no webhook simples', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// WEBHOOK MIKROTIK ESPECIFICO
// ============================================
app.post('/webhook/mikrotik', async (req, res) => {
  try {
    const { host, interface, status, ip, mac } = req.body;
    
    let client = null;
    if (ip) client = findClientByIdentifier(ip, 'ip');
    if (!client && mac) client = findClientByIdentifier(mac, 'mac');
    
    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }

    if (status === 'down' || status === 'disabled') {
      await handleNetworkDown(client, { interface, host }, { type: 'mikrotik' });
    } else {
      await handleNetworkUp(client, { interface, host }, { type: 'mikrotik' });
    }

    res.json({ success: true });
  } catch (error) {
    logger.error('Erro no webhook MikroTik', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// ROTA PARA ADICIONAR CLIENTE
// ============================================
app.post('/api/clients', async (req, res) => {
  try {
    const { name, phone, ip, mac, serial, onu_id, address, plan } = req.body;
    
    if (!name || !phone) {
      return res.status(400).json({ error: 'Nome e telefone são obrigatórios' });
    }

    const result = addClient({ name, phone, ip, mac, serial, onu_id, address, plan });
    
    logger.info('Cliente adicionado', { name, phone });
    res.json({ success: true, id: result.id });
  } catch (error) {
    logger.error('Erro ao adicionar cliente', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// LISTAR CLIENTES
// ============================================
app.get('/api/clients', (req, res) => {
  const clients = loadClients();
  res.json(clients);
});

// ============================================
// VERIFICAR STATUS DE UM CLIENTE
// ============================================
app.get('/api/clients/:identifier', (req, res) => {
  const { identifier } = req.params;
  const client = findClientByIdentifier(identifier, 'ip') || 
                 findClientByIdentifier(identifier, 'mac') ||
                 findClientByIdentifier(identifier, 'serial');
  
  if (!client) {
    return res.status(404).json({ error: 'Cliente não encontrado' });
  }
  
  res.json(client);
});

// ============================================
// ENVIAR MENSAGEM MANUAL
// ============================================
app.post('/api/send', async (req, res) => {
  try {
    const { phone, message } = req.body;
    
    if (!phone || !message) {
      return res.status(400).json({ error: 'Telefone e mensagem são obrigatórios' });
    }

    await sendWhatsAppMessage(phone, message);
    logger.info('Mensagem enviada manualmente', { phone });
    
    res.json({ success: true });
  } catch (error) {
    logger.error('Erro ao enviar mensagem', { error: error.message });
    res.status(500).json({ error: 'Erro ao enviar mensagem' });
  }
});

// ============================================
// HEALTH CHECK
// ============================================
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ============================================
// HANDLERS DE EVENTOS
// ============================================
async function handleNetworkDown(client, details, equipment) {
  logger.info('Rede caindo', { client: client.name, details });
  
  // Atualizar status no banco
  updateClientStatus(client.id, 'down');
  
  // Mensagem de alerta
  const message = `⚠️ *Olá, ${client.name}!*

Identificamos uma queda na sua conexão de internet.

Nosso equipo técnico já foi acionado e está trabalhando para restabelecer o serviço.

Tempo estimado de reparo: 30-60 minutos.

Agradecemos sua paciência! 🙏`;

  try {
    await sendWhatsAppMessage(client.phone, message);
    logger.info('Mensagem de queda enviada', { client: client.name, phone: client.phone });
  } catch (error) {
    logger.error('Erro ao enviar mensagem de queda', { error: error.message, client: client.name });
  }
}

async function handleNetworkUp(client, details, equipment) {
  logger.info('Rede voltando', { client: client.name, details });
  
  // Atualizar status no banco
  updateClientStatus(client.id, 'up');
  
  // Mensagem de restabelecimento
  const message = `✅ *Olá, ${client.name}!*

Sua conexão de internet foi restabelecida!

Caso ainda esteja sem acesso, reinicie seu equipamento (ONU/Router).

Qualquer problema, entre em contato.

Att,
Equipe de Suporte`;

  try {
    await sendWhatsAppMessage(client.phone, message);
    logger.info('Mensagem de restabelecimento enviada', { client: client.name, phone: client.phone });
  } catch (error) {
    logger.error('Erro ao enviar mensagem de restabelecimento', { error: error.message, client: client.name });
  }
}

async function handleNetworkSlow(client, details, equipment) {
  logger.info('Rede lenta', { client: client.name, details });
  
  const message = `📶 *Olá, ${client.name}!*

Detectamos instabilidade na sua conexão.

Estamos monitorando e caso necessário, enviaremos uma equipe técnica ao local.

Obrigado pela compreensão!`;

  try {
    await sendWhatsAppMessage(client.phone, message);
  } catch (error) {
    logger.error('Erro ao enviar mensagem de lentidão', { error: error.message });
  }
}

// ============================================
// INICIAR SERVIDOR
// ============================================
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  logger.info(`🚀 ISP Monitor Server iniciado na porta ${PORT}`);
  logger.info(`📡 Webhooks disponíveis:`);
  logger.info(`   POST /webhook/olt - OLT genérico`);
  logger.info(`   POST /webhook/simple - Formato simples (ip/mac/serial)`);
  logger.info(`   POST /webhook/mikrotik - MikroTik específico`);
  logger.info(`   POST /api/clients - Adicionar cliente`);
  logger.info(`   GET  /api/clients - Listar clientes`);
});

module.exports = app;
