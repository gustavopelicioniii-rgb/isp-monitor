require('dotenv').config();
const axios = require('axios');
const { loadClients, findClientByIdentifier, updateClientStatus, getRecentEvents, logMessage } = require('./database');
const { sendWhatsAppMessage } = require('./whatsapp');
const logger = require('./logger');

const CRM_WEBHOOK_URL = process.env.CRM_WEBHOOK_URL;

/**
 * ============================================
 * AUTOMATION 1: Survey Pós-Outage
 * ============================================
 * Envia pesquisa de satisfação 30 minutos após restabelecimento
 */
class PostOutageSurvey {
  constructor() {
    this.pendingSurveys = new Map(); // clientId -> timestamp
    this.SURVEY_DELAY_MS = 30 * 60 * 1000; // 30 minutos
  }

  // Chamar quando a rede voltar
  async onNetworkUp(client, details) {
    const surveyMessage = `✅ *Olá, ${client.name}!*

Sua conexão foi restabelecida.

Gostaríamos de saber: como foi sua experiência durante a interrupção?

Responda com uma nota de 1 a 5:
1 - Péssimo
2 - Ruim  
3 - Regular
4 - Bom
5 - Excelente

Sua opinião é muito importante para melhorarmos nosso serviço! 🙏`;

    try {
      await sendWhatsAppMessage(client.phone, surveyMessage);
      logger.info('Survey pós-outage enviado', { client: client.name });
      
      // Registrar que survey foi enviado
      this.pendingSurveys.set(client.id, {
        timestamp: Date.now(),
        eventDetails: details
      });
      
    } catch (error) {
      logger.error('Erro ao enviar survey', { error: error.message });
    }
  }

  // Processar resposta do survey (chamar via webhook /survey-response)
  async processSurveyResponse(clientId, rating) {
    const surveyData = this.pendingSurveys.get(clientId);
    
    if (!surveyData) {
      logger.warn('Survey response sem survey pendente', { clientId });
      return;
    }

    const client = loadClients().find(c => c.id === clientId);
    if (!client) return;

    // Classificar satisfação
    let satisfaction = 'regular';
    if (rating >= 5) satisfaction = 'excellent';
    else if (rating >= 4) satisfaction = 'good';
    else if (rating >= 3) satisfaction = 'regular';
    else if (rating >= 2) satisfaction = 'poor';
    else satisfaction = 'critical';

    // Se nota baixa, notificar time de retention
    if (rating <= 2) {
      await this.notifyRetentionTeam(client, surveyData, rating);
    }

    // Enviar thank you message
    const thankYouMessages = {
      'excellent': `🎉 *Obrigado, ${client.name}!* \n\nFicamos muito felizes com sua satisfação!\n\nContinue aproveitando seu plano!`,
      'good': `👍 *Obrigado, ${client.name}!* \n\nAgradecemos seu feedback!\n\nEstamos sempre melhorando.`,
      'regular': `📝 *Obrigado pelo feedback, ${client.name}!* \n\nVamos trabalhar para melhorar.\n\nQualquer problema, estamos à disposição!`,
      'poor': `😔 *Lamentamos sua experiência, ${client.name}*.\n\nJá registramos seu feedback.\n\nNossa equipe irá entrar em contato.`,
      'critical': `😠 *Pedimos sinceras desculpas, ${client.name}*.\n\nSua insatisfação foi registrada com prioridade.\n\nUm supervisor entrará em contato nas próximas 24h.`
    };

    try {
      await sendWhatsAppMessage(client.phone, thankYouMessages[satisfaction]);
      
      // Log para CRM se configurado
      if (CRM_WEBHOOK_URL) {
        await this.sendToCRM(client, satisfaction, surveyData);
      }
      
    } catch (error) {
      logger.error('Erro ao enviar resposta do survey', { error: error.message });
    }

    // Remover survey pendente
    this.pendingSurveys.delete(clientId);
  }

  // Notificar time de retention para casos ruins
  async notifyRetentionTeam(client, surveyData, rating) {
    const retentionMessage = `🚨 *ALERTA RETENTION*

*Cliente:* ${client.name}
*Telefone:* ${client.phone}
*Plano:* ${client.plan || 'N/A'}
*Endereço:* ${client.address || 'N/A'}

*Problema:* Queda de rede
*Rating:* ${rating}/5

*Último contato:* ${client.last_down || 'N/A'}

⚠️ Ação necessária!`;

    // Enviar para Telegram ou WhatsApp do manager
    const RETENTION_PHONE = process.env.RETENTION_TEAM_PHONE;
    
    if (RETENTION_PHONE) {
      try {
        await sendWhatsAppMessage(RETENTION_PHONE, retentionMessage);
        logger.info('Alerta retention enviado', { client: client.name });
      } catch (error) {
        logger.error('Erro ao notificar retention', { error: error.message });
      }
    }

    // Também enviar para webhook do CRM
    if (CRM_WEBHOOK_URL) {
      try {
        await axios.post(CRM_WEBHOOK_URL, {
          event: 'churn_risk',
          client: {
            id: client.id,
            name: client.name,
            phone: client.phone,
            plan: client.plan,
            address: client.address
          },
          survey: {
            rating: rating,
            satisfaction: satisfaction,
            timestamp: new Date().toISOString()
          },
          source: 'post_outage_survey'
        });
      } catch (error) {
        logger.error('Erro ao enviar pro CRM', { error: error.message });
      }
    }
  }

  async sendToCRM(client, satisfaction, surveyData) {
    try {
      await axios.post(CRM_WEBHOOK_URL, {
        event: 'survey_completed',
        client_id: client.id,
        client_name: client.name,
        satisfaction: satisfaction,
        timestamp: new Date().toISOString(),
        source: 'whatsapp_survey'
      });
    } catch (error) {
      logger.error('Erro ao enviar pro CRM', { error: error.message });
    }
  }
}

/**
 * ============================================
 * AUTOMATION 2: Speed Monitor (Alertas de Lentidão)
 * ============================================
 * Monitora velocidade e detecta degradação
 */
class SpeedMonitor {
  constructor() {
    this.speedHistory = new Map(); // clientId -> [{timestamp, speed}]
    this.SPEED_THRESHOLD_MBPS = process.env.SPEED_THRESHOLD_MBPS || 10; // Mbps mínimo
    this.HISTORY_WINDOW_MS = 60 * 60 * 1000; // 1 hora
  }

  // Registrar medição de velocidade (chamar via webhook /speed-test)
  async recordSpeedTest(clientId, speedMbps, latencyMs = null) {
    if (!this.speedHistory.has(clientId)) {
      this.speedHistory.set(clientId, []);
    }

    const history = this.speedHistory.get(clientId);
    const now = Date.now();

    // Adicionar nova medição
    history.push({
      timestamp: now,
      speed: speedMbps,
      latency: latencyMs
    });

    // Limpar medições antigas (mais de 1 hora)
    const cutoff = now - this.HISTORY_WINDOW_MS;
    this.speedHistory.set(clientId, history.filter(m => m.timestamp > cutoff));

    // Verificar se precisa alertar
    await this.checkAndAlert(clientId);
  }

  // Verificar se velocidade está degrada
  async checkAndAlert(clientId) {
    const history = this.speedHistory.get(clientId);
    if (!history || history.length < 3) return; // Precisa de pelo menos 3 medições

    const client = loadClients().find(c => c.id === clientId);
    if (!client) return;

    // Calcular média das últimas medições
    const recentReadings = history.slice(-5);
    const avgSpeed = recentReadings.reduce((sum, m) => sum + m.speed, 0) / recentReadings.length;
    
    // Verificar se velocidade está abaixo do threshold
    if (avgSpeed < this.SPEED_THRESHOLD_MBPS) {
      // Verificar se já alertamos recentemente (evitar spam)
      const lastAlert = await this.getLastAlertTime(clientId);
      const hoursSinceAlert = lastAlert ? (Date.now() - lastAlert) / (1000 * 60 * 60) : 24;

      if (hoursSinceAlert >= 4) { // Mínimo 4 horas entre alertas
        await this.sendSlowNetworkAlert(client, avgSpeed);
        await this.setLastAlertTime(clientId, Date.now());
      }
    }
  }

  async sendSlowNetworkAlert(client, avgSpeed) {
    const message = `📶 *Olá, ${client.name}!*

Detectamos que sua velocidade está abaixo do esperado (${avgSpeed.toFixed(1)} Mbps).

Possíveis causas:
• many dispositivos conectados
• Problemas no cabeamento
• Interferência de sinal

*O que fazer:*
1. Reinicie seu router/ONU
2. Desconecte dispositivos não usados
3. Teste via cabo ethernet

Se o problema persistir, envie *1* para agendarmos uma visita técnica.

Ou aguarde, nossa equipe já está verificando! 🔧`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Alerta de lentidão enviado', { client: client.name, speed: avgSpeed });
      
      // Log pro CRM
      if (CRM_WEBHOOK_URL) {
        await axios.post(CRM_WEBHOOK_URL, {
          event: 'slow_network_alert',
          client_id: client.id,
          client_name: client.name,
          avg_speed: avgSpeed,
          threshold: this.SPEED_THRESHOLD_MBPS
        });
      }
    } catch (error) {
      logger.error('Erro ao enviar alerta de lentidão', { error: error.message });
    }
  }

  async getLastAlertTime(clientId) {
    // Implementação simples - em produção usar banco de dados
    return null;
  }

  async setLastAlertTime(clientId, timestamp) {
    // Implementação simples - em produção usar banco de dados
  }
}

/**
 * ============================================
 * AUTOMATION 3: Renewal Reminder
 * ============================================
 * Lembra clientes de renovação de contrato
 */
class RenewalReminder {
  constructor() {
    this.lastReminder = new Map(); // clientId -> lastReminderDate
  }

  // Verificar contratos vencendo (chamar diariamente via cron)
  async checkUpcomingRenewals(daysUntilRenewal = 30) {
    const clients = loadClients();
    const renewals = [];

    for (const client of clients) {
      if (!client.contract_end_date) continue;

      const daysUntil = this.calculateDaysUntil(client.contract_end_date);
      
      if (daysUntil <= daysUntilRenewal && daysUntil > 0) {
        // Verificar se já lembraremos最近
        const lastReminder = this.lastReminder.get(client.id);
        if (lastReminder && (Date.now() - lastReminder) < 7 * 24 * 60 * 60 * 1000) {
          continue; // Já lembramos há menos de 7 dias
        }

        renewals.push({ client, daysUntil });
      }
    }

    return renewals;
  }

  // Enviar lembrete de renovação
  async sendRenewalReminder(client, daysUntil) {
    let message;
    
    if (daysUntil <= 7) {
      message = `⏰ *Olá, ${client.name}!*

Seu contrato vence em ${daysUntil} dia${daysUntil > 1 ? 's' : ''}!

Temos uma *condição especial* pra você:
- Desconto de 10% na renovação
- Instalação de WiFi 6 gratuite
- Mês de HBO Max grátis

Quer conhecer? Responda *1* pra falar com nossa equipe!`;
    } else {
      message = `📅 *Olá, ${client.name}!*

Seu plano está vencendo em ${daysUntil} dias.

Já preparamos uma *condição especial* pra você continuar com a gente!

Responda *1* e um consultor entra em contato!`;
    }

    try {
      await sendWhatsAppMessage(client.phone, message);
      this.lastReminder.set(client.id, Date.now());
      logger.info('Lembrete de renovação enviado', { client: client.name, daysUntil });
    } catch (error) {
      logger.error('Erro ao enviar lembrete', { error: error.message });
    }
  }

  calculateDaysUntil(dateString) {
    const endDate = new Date(dateString);
    const today = new Date();
    const diffTime = endDate - today;
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }
}

/**
 * ============================================
 * AUTOMATION 4: Follow-up Suporte
 * ============================================
 * Follow-up após ticket de suporte
 */
class SupportFollowUp {
  async sendFollowUp(client, ticketId) {
    const message = `📞 *Olá, ${client.name}!*

Ticket #${ticketId}

Como podemos ajudar?

Sua solicitação foi:
✅ Resolvida - Se ainda tiver dúvidas, responda aqui
🔄 Em andamento - Estamos trabalhando nisso
❌ Não resolvid - Um técnico entrará em contato em breve

Responda com seu feedback pra continuarmos melhorando!`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Follow-up enviado', { client: client.name, ticket: ticketId });
    } catch (error) {
      logger.error('Erro ao enviar follow-up', { error: error.message });
    }
  }
}

/**
 * ============================================
 * AUTOMATION 5: Monthly Quality Report
 * ============================================
 * Envia relatório mensal de qualidade
 */
class MonthlyReport {
  async generateAndSend(client) {
    // Em produção, buscar这些 dados do banco
    const message = `📊 *Relatório Mensal de Qualidade*

*Cliente:* ${client.name}
*Plano:* ${client.plan || '200MB'}

*Seu histórico este mês:*
━━━━━━━━━━━━━━━
📶 *Velocidade média:* 195 MBps ✅
⏱️ *Latência:* 12ms ✅
🕐 *Uptime:* 99.8% ✅
📨 *Tickets:* 0
━━━━━━━━━━━━━━━

*Parabéns!* Você está entre os 15% dos clientes com melhor performance.

Continue aproveitando seu plano! 🚀

Att,
Equipe de Suporte`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Relatório mensal enviado', { client: client.name });
    } catch (error) {
      logger.error('Erro ao enviar relatório', { error: error.message });
    }
  }
}

// Instâncias globais
const postOutageSurvey = new PostOutageSurvey();
const speedMonitor = new SpeedMonitor();
const renewalReminder = new RenewalReminder();
const supportFollowUp = new SupportFollowUp();
const monthlyReport = new MonthlyReport();

module.exports = {
  postOutageSurvey,
  speedMonitor,
  renewalReminder,
  supportFollowUp,
  monthlyReport
};
