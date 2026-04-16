require('dotenv').config();
const express = require('express');
const cron = require('node-cron');
const { loadClients, findClientByIdentifier, addClient, updateClientStatus, getClientByPhone } = require('./database');
const { sendWhatsAppMessage, sendBulkWhatsAppMessage } = require('./whatsapp');
const { identifyClient, parseWebhookData } = require('./identifier');
const logger = require('./logger');
const { postOutageSurvey, speedMonitor, renewalReminder } = require('./automations');
const { paymentFailureAlert, loyaltyMessages, monthlyQualityReport, proactiveUpsell, competitorAlert } = require('./automations-extra');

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

  // Disparar survey pós-outage (Automation 1)
  setTimeout(() => {
    postOutageSurvey.onNetworkUp(client, details);
  }, 30 * 60 * 1000); // 30 minutos após restabelecimento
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
// AUTOMATION 2: Speed Test Webhook
// ============================================
app.post('/webhook/speed-test', async (req, res) => {
  try {
    const { ip, mac, serial, speed_mbps, latency_ms, client_id } = req.body;
    
    let client = null;
    if (client_id) {
      client = loadClients().find(c => c.id === client_id);
    }
    if (!client && ip) {
      client = findClientByIdentifier(ip, 'ip');
    }
    if (!client && mac) {
      client = findClientByIdentifier(mac, 'mac');
    }
    if (!client && serial) {
      client = findClientByIdentifier(serial, 'serial');
    }
    
    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }
    
    // Registrar medição e verificar alertas
    await speedMonitor.recordSpeedTest(client.id, speed_mbps, latency_ms);
    
    logger.info('Speed test registrado', { client: client.name, speed: speed_mbps });
    res.json({ success: true });
  } catch (error) {
    logger.error('Erro no speed test webhook', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION 1: Survey Response Webhook
// ============================================
app.post('/webhook/survey-response', async (req, res) => {
  try {
    const { phone, rating, message } = req.body;
    
    // rating: 1-5 (nota do survey)
    if (!phone || !rating) {
      return res.status(400).json({ error: 'Telefone e rating são obrigatórios' });
    }
    
    // Buscar cliente pelo telefone
    const client = loadClients().find(c => 
      c.phone === phone || 
      c.phone.replace(/\D/g, '') === phone.replace(/\D/g, '')
    );
    
    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }
    
    // Processar resposta do survey
    await postOutageSurvey.processSurveyResponse(client.id, parseInt(rating));
    
    res.json({ success: true });
  } catch (error) {
    logger.error('Erro no survey response', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION 3: Renewal Reminders
// ============================================
app.get('/api/renewals/check', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    const renewals = await renewalReminder.checkUpcomingRenewals(days);
    res.json({ renewals });
  } catch (error) {
    logger.error('Erro ao verificar renewals', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.post('/api/renewals/send-reminders', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    const renewals = await renewalReminder.checkUpcomingRenewals(days);
    
    let sent = 0;
    for (const { client, daysUntil } of renewals) {
      await renewalReminder.sendRenewalReminder(client, daysUntil);
      sent++;
    }
    
    res.json({ success: true, sent });
  } catch (error) {
    logger.error('Erro ao enviar reminders', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION: Support Follow-up
// ============================================
app.post('/api/followup', async (req, res) => {
  try {
    const { ticket_id, client_phone, action } = req.body;
    
    if (!ticket_id || !client_phone) {
      return res.status(400).json({ error: 'ticket_id e client_phone são obrigatórios' });
    }
    
    const client = loadClients().find(c => 
      c.phone.includes(client_phone) || 
      client_phone.includes(c.phone.replace(/\D/g, ''))
    );
    
    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }
    
    const { supportFollowUp } = require('./automations');
    await supportFollowUp.sendFollowUp(client, ticket_id);
    
    res.json({ success: true });
  } catch (error) {
    logger.error('Erro no follow-up', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION 6: Payment Webhook
// ============================================
app.post('/webhook/payment', async (req, res) => {
  try {
    const { phone, status, amount, due_date, payment_method, failure_reason } = req.body;
    
    if (!phone || !status) {
      return res.status(400).json({ error: 'Telefone e status são obrigatórios' });
    }
    
    const client = loadClients().find(c => 
      c.phone.includes(phone) || phone.includes(c.phone.replace(/\D/g, ''))
    );
    
    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }
    
    const paymentData = { amount, due_date, payment_method, failure_reason };
    
    if (status === 'failed') {
      await paymentFailureAlert.onPaymentFailed(client, paymentData);
    } else if (status === 'success') {
      await paymentFailureAlert.onPaymentReceived(client, paymentData);
    }
    
    res.json({ success: true });
  } catch (error) {
    logger.error('Erro no payment webhook', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION 7: Birthday/Anniversary Trigger
// ============================================
app.get('/api/loyalty/check-birthdays', async (req, res) => {
  try {
    const count = await loyaltyMessages.checkBirthdays();
    res.json({ success: true, birthdayMessagesSent: count });
  } catch (error) {
    logger.error('Erro ao verificar birthdays', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.get('/api/loyalty/check-anniversaries', async (req, res) => {
  try {
    await loyaltyMessages.checkCustomerAnniversary();
    res.json({ success: true });
  } catch (error) {
    logger.error('Erro ao verificar anniversaries', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION 8: Monthly Report Trigger
// ============================================
app.get('/api/reports/monthly', async (req, res) => {
  try {
    const sent = await monthlyQualityReport.generateMonthlyReports();
    res.json({ success: true, reportsSent: sent });
  } catch (error) {
    logger.error('Erro ao gerar relatórios', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION 9: Upsell
// ============================================
app.get('/api/upsell/analyze', async (req, res) => {
  try {
    const candidates = await proactiveUpsell.analyzeClientsForUpsell();
    res.json({ success: true, candidates });
  } catch (error) {
    logger.error('Erro ao analisar upsell', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

app.post('/api/upsell/send', async (req, res) => {
  try {
    const { client_id } = req.body;
    
    if (client_id) {
      // Enviar pra cliente específico
      const client = loadClients().find(c => c.id === client_id);
      if (!client) {
        return res.status(404).json({ error: 'Cliente não encontrado' });
      }
      const analysis = await proactiveUpsell.analyzeClient(client);
      await proactiveUpsell.sendUpsellOffer(client, analysis);
      res.json({ success: true });
    } else {
      // Enviar pra todos os candidatos
      const result = await proactiveUpsell.sendBulkUpsell();
      res.json({ success: true, ...result });
    }
  } catch (error) {
    logger.error('Erro ao enviar upsell', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// AUTOMATION 10: Competitor Alert Webhook
// ============================================
app.post('/webhook/social-mention', async (req, res) => {
  try {
    const { phone, source, mention } = req.body;
    
    if (!phone || !source) {
      return res.status(400).json({ error: 'Telefone e source são obrigatórios' });
    }
    
    await competitorAlert.onSocialMention(phone, source, mention);
    res.json({ success: true });
  } catch (error) {
    logger.error('Erro no social mention webhook', { error: error.message });
    res.status(500).json({ error: 'Erro interno' });
  }
});

// ============================================
// CRON JOBS PARA AUTOMATIONS
// ============================================
// Verificar renovações todo dia às 9h
cron.schedule('0 9 * * *', async () => {
  logger.info('Executando check de renovações...');
  try {
    const renewals = await renewalReminder.checkUpcomingRenewals(30);
    for (const { client, daysUntil } of renewals) {
      await renewalReminder.sendRenewalReminder(client, daysUntil);
    }
    logger.info(`Renovações: ${renewals.length} clientes notificados`);
  } catch (error) {
    logger.error('Erro no cron de renovações', { error: error.message });
  }
});

// Verificar aniversários todo dia às 8h
cron.schedule('0 8 * * *', async () => {
  logger.info('Executando check de aniversários...');
  try {
    const count = await loyaltyMessages.checkBirthdays();
    logger.info(`Aniversários: ${count} mensagens enviadas`);
  } catch (error) {
    logger.error('Erro no cron de birthdays', { error: error.message });
  }
});

// Verificar anniversary de clientes toda dia às 8:30
cron.schedule('30 8 * * *', async () => {
  logger.info('Executando check de anniversaries...');
  try {
    await loyaltyMessages.checkCustomerAnniversary();
  } catch (error) {
    logger.error('Erro no cron de anniversaries', { error: error.message });
  }
});

// Upsell análise toda segunda-feira às 10h
cron.schedule('0 10 * * 1', async () => {
  logger.info('Executando análise de upsell...');
  try {
    const candidates = await proactiveUpsell.analyzeClientsForUpsell();
    logger.info(`Upsell: ${candidates.length} candidatos identificados`);
  } catch (error) {
    logger.error('Erro no cron de upsell', { error: error.message });
  }
});

logger.info('⏰ Cron jobs configurados');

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
  logger.info(`   POST /webhook/speed-test - Teste de velocidade`);
  logger.info(`   POST /webhook/survey-response - Resposta de pesquisa`);
  logger.info(`   POST /webhook/payment - Pagamento (failed/success)`);
  logger.info(`   POST /webhook/social-mention - Menção em redes sociais`);
  logger.info(`📋 API:`);
  logger.info(`   POST /api/clients - Adicionar cliente`);
  logger.info(`   GET  /api/clients - Listar clientes`);
  logger.info(`   GET  /api/renewals/check - Verificar renovações`);
  logger.info(`   POST /api/renewals/send-reminders - Enviar lembretes`);
  logger.info(`   POST /api/followup - Follow-up de suporte`);
  logger.info(`   GET  /api/loyalty/check-birthdays - Verificar birthdays`);
  logger.info(`   GET  /api/loyalty/check-anniversaries - Verificar anniversaries`);
  logger.info(`   GET  /api/reports/monthly - Gerar relatórios mensais`);
  logger.info(`   GET  /api/upsell/analyze - Analisar candidatos a upgrade`);
  logger.info(`   POST /api/upsell/send - Enviar ofertas de upgrade`);
});

module.exports = app;
