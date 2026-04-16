require('dotenv').config();
const axios = require('axios');
const { loadClients } = require('./database');
const { sendWhatsAppMessage } = require('./whatsapp');
const logger = require('./logger');

const CRM_WEBHOOK_URL = process.env.CRM_WEBHOOK_URL;
const RETENTION_TEAM_PHONE = process.env.RETENTION_TEAM_PHONE;

/**
 * ============================================
 * AUTOMATION 6: Alertas de Inadimplência
 * ============================================
 * Notifica imediatamente quando pagamento falha
 */
class PaymentFailureAlert {
  
  // Chamar quando um pagamento falhar
  async onPaymentFailed(client, paymentData) {
    const { amount, due_date, payment_method, failure_reason } = paymentData;

    const message = `⚠️ *Olá, ${client.name}!*

Identificamos que seu pagamento não foi processado.

*Detalhes:*
- Valor: R$ ${amount}
- Vencimento: ${due_date}
- Motivo: ${failure_reason || 'Não identificado'}

*O que fazer:*
Clique no link para regularizar agora:
[LINK_PAGAMENTO]

📌 *Importante:* Regularize em até 5 dias para evitar suspensão do serviço.

Qualquer dúvida, responda aqui!`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Alerta de inadimplência enviado', { client: client.name, amount });
      
      // Log para CRM
      await this.logToCRM(client, 'payment_failed', paymentData);
      
      // Se valor alto ou cliente antiquity, notificar retention
      if (parseFloat(amount) > 200 || client.months_as_customer > 24) {
        await this.notifyRetentionForPayment(client, paymentData);
      }
      
    } catch (error) {
      logger.error('Erro ao enviar alerta de pagamento', { error: error.message });
    }
  }

  // 2º lembrete (3 dias depois)
  async onPaymentFailedReminder(client, paymentData) {
    const message = `⏰ *Último aviso, ${client.name}!*

Seu pagamento de R$ ${paymentData.amount} ainda não foi realizado.

⚠️ *Atenção:* Seu serviço pode ser suspenso em 2 dias!

Regularize agora: [LINK_PAGAMENTO]

Evite a suspensão. Estamos à disposição!`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Lembrete de inadimplência enviado', { client: client.name });
    } catch (error) {
      logger.error('Erro ao enviar lembrete', { error: error.message });
    }
  }

  // Notificar quando pagar
  async onPaymentReceived(client, paymentData) {
    const message = `✅ *Pagamento confirmado, ${client.name}!*

Recebemos seu pagamento de R$ ${paymentData.amount}.

Obrigado pela confiança!

Att,
Equipe Financeira`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Confirmação de pagamento enviada', { client: client.name });
    } catch (error) {
      logger.error('Erro ao enviar confirmação', { error: error.message });
    }
  }

  async notifyRetentionForPayment(client, paymentData) {
    if (!RETENTION_TEAM_PHONE) return;

    const retentionMessage = `💰 *ALERTA RETENTION - Inadimplência*

*Cliente:* ${client.name}
*Telefone:* ${client.phone}
*Plano:* ${client.plan || 'N/A'}
*Valor:* R$ ${paymentData.amount}
*Antiguidade:* ${client.months_as_customer || 'N/A'} meses

⚠️ Cliente antigo ou valor alto.
Ação de retention pode ser necessária!`;

    try {
      await sendWhatsAppMessage(RETENTION_TEAM_PHONE, retentionMessage);
    } catch (error) {
      logger.error('Erro ao notificar retention', { error: error.message });
    }
  }

  async logToCRM(client, event, data) {
    if (!CRM_WEBHOOK_URL) return;
    try {
      await axios.post(CRM_WEBHOOK_URL, {
        event,
        client: { id: client.id, name: client.name, phone: client.phone },
        data,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      logger.error('Erro ao log pro CRM', { error: error.message });
    }
  }
}

/**
 * ============================================
 * AUTOMATION 7: Mensagens de Aniversário / Loyalty
 * ============================================
 * Parabéns e mensagens de loyalty
 */
class LoyaltyMessages {
  
  // Verificar aniversários hoje (chamar via cron diário)
  async checkBirthdays() {
    const clients = loadClients();
    const today = new Date();
    const todayMonth = today.getMonth() + 1;
    const todayDay = today.getDate();

    const birthdayClients = clients.filter(client => {
      if (!client.birthdate) return false;
      const birth = new Date(client.birthdate);
      return birth.getMonth() + 1 === todayMonth && birth.getDate() === todayDay;
    });

    for (const client of birthdayClients) {
      await this.sendBirthdayMessage(client);
    }

    return birthdayClients.length;
  }

  async sendBirthdayMessage(client) {
    // Calcular anos como cliente
    const yearsAsCustomer = client.created_at 
      ? Math.floor((Date.now() - new Date(client.created_at)) / (1000 * 60 * 60 * 24 * 365))
      : 0;

    let message = `🎉 *Feliz Aniversário, ${client.name}!*

Parabéns pelo seu dia! 

Que este novo ano de vida seja repleto de saúde, paz e muitas conexões rápidas! 😄

Como presente, você ganhar:
🎁 *Mês de HBO Max grátis* (válido por 30 dias)

Quer ativar? Responda *SIM*!`;

    // Se cliente há muito tempo, mensagem especial
    if (yearsAsCustomer >= 2) {
      message = `🎉 *Feliz Aniversário, ${client.name}!*

Você está com a gente há ${yearsAsCustomer} anos!

Parabéns pela sua fidelidade! 🎂

*Presente especial:*
🎁 *Mês de assinatura VIP gratis*
🎁 *Upgrade de velocidade por 3 meses*

Responda *SIM* pra aproveitar!`;
    }

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Mensagem de aniversário enviada', { client: client.name, yearsAsCustomer });
    } catch (error) {
      logger.error('Erro ao enviar aniversário', { error: error.message });
    }
  }

  // Mensagem de "anos como cliente"
  async checkCustomerAnniversary() {
    const clients = loadClients();
    const today = new Date();

    for (const client of clients) {
      if (!client.created_at) continue;
      
      const created = new Date(client.created_at);
      const yearsAgo = today.getFullYear() - created.getFullYear();
      
      // Checar se hoje é anniversary (mesmo dia e mês)
      if (today.getMonth() === created.getMonth() && today.getDate() === created.getDate() && yearsAgo >= 1) {
        await this.sendAnniversaryMessage(client, yearsAgo);
      }
    }
  }

  async sendAnniversaryMessage(client, years) {
    const perks = years >= 3 
      ? '🎁 Upgrade de plano por 1 mês\n🎁 Desconto permanente de 10%'
      : '🎁 Mês de HBO Max grátis';

    const message = `💜 *Você está com a gente há ${years} ano${years > 1 ? 's' : ''}!*

${client.name}, queremos agradecer sua confiança!

*Seu presente:*
${perks}

Continue conosco! 🚀`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Mensagem de anniversary enviada', { client: client.name, years });
    } catch (error) {
      logger.error('Erro ao enviar anniversary', { error: error.message });
    }
  }
}

/**
 * ============================================
 * AUTOMATION 8: Relatório Mensal de Qualidade
 * ============================================
 * Envia relatório mensal com métricas
 */
class MonthlyQualityReport {
  
  // Gerar relatório para todos os clientes (chamar mensalmente)
  async generateMonthlyReports() {
    const clients = loadClients();
    let sent = 0;

    for (const client of clients) {
      try {
        await this.sendMonthlyReport(client);
        sent++;
        // Delay entre envios para evitar rate limit
        await new Promise(resolve => setTimeout(resolve, 1000));
      } catch (error) {
        logger.error('Erro ao enviar relatório mensal', { client: client.name, error: error.message });
      }
    }

    logger.info('Relatórios mensais enviados', { total: sent });
    return sent;
  }

  async sendMonthlyReport(client) {
    // Em produção, buscar dados reais do banco/monitoring
    // Por enquanto, usando dados simulados
    const data = this.generateMockData(client);

    const message = `📊 *Relatório Mensal de Qualidade*

*Cliente:* ${client.name}
*Plano:* ${client.plan || '200MB'}
*Período:* ${data.period}

━━━━━━━━━━━━━━━
📶 *VELOCIDADE*
Média: ${data.avgSpeed} Mbps
Mínima: ${data.minSpeed} Mbps
━━━━━━━━━━━━━━━
⏱️ *LATÊNCIA*
Média: ${data.avgLatency} ms
━━━━━━━━━━━━━━━
🕐 *UPTIME*
${data.uptime}%
━━━━━━━━━━━━━━━
📨 *SUPORTE*
Tickets: ${data.tickets}
Resolvidos: ${data.ticketsResolved}
━━━━━━━━━━━━━━━

${this.getPerformanceEmoji(data.uptime, data.avgSpeed)}

${data.isTopPerformer ? '🏆 Você está entre os 10% com melhor performance!' : ''}

Obrigado por confiar na gente!

Att,
Equipe de Qualidade`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Relatório mensal enviado', { client: client.name });
    } catch (error) {
      logger.error('Erro ao enviar relatório', { error: error.message });
      throw error;
    }
  }

  generateMockData(client) {
    // Em produção, calcular baseado em dados reais
    const avgSpeed = (190 + Math.random() * 10).toFixed(1);
    const uptime = (99.5 + Math.random() * 0.5).toFixed(1);
    const isTopPerformer = parseFloat(uptime) > 99.8 && parseFloat(avgSpeed) > 195;

    return {
      period: new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }),
      avgSpeed,
      minSpeed: (parseFloat(avgSpeed) - 20).toFixed(1),
      avgLatency: (10 + Math.random() * 5).toFixed(0),
      uptime,
      tickets: Math.floor(Math.random() * 2),
      ticketsResolved: Math.floor(Math.random() * 2),
      isTopPerformer
    };
  }

  getPerformanceEmoji(uptime, speed) {
    const up = parseFloat(uptime);
    const sp = parseFloat(speed);

    if (up >= 99.9 && sp >= 200) return '🌟 *Performance excepcional!*';
    if (up >= 99.8 && sp >= 180) return '✅ *Ótimo desempenho!*';
    if (up >= 99.5) return '👍 *Bom desempenho*';
    return '📶 *Pode melhorar*';
  }
}

/**
 * ============================================
 * AUTOMATION 9: Upsell Proativo
 * ============================================
 * Identifica clientes que podem fazer upgrade
 */
class ProactiveUpsell {
  
  // Analisar clientes para upsell (chamar semanalmente)
  async analyzeClientsForUpsell() {
    const clients = loadClients();
    const upsellCandidates = [];

    for (const client of clients) {
      const analysis = await this.analyzeClient(client);
      if (analysis.shouldUpsell) {
        upsellCandidates.push(analysis);
      }
    }

    return upsellCandidates;
  }

  async analyzeClient(client) {
    // Critérios de upsell:
    // 1. Velocidade média alta (usando muito)
    // 2. Muitos dispositivos (familia grande)
    // 3. Plano básico (100MB ou menos)
    // 4. Cliente há mais de 6 meses

    // Por simplicidade, simulando análise
    const currentSpeed = parseFloat(client.plan) || 100;
    const monthsActive = client.created_at 
      ? Math.floor((Date.now() - new Date(client.created_at)) / (1000 * 60 * 60 * 24 * 30))
      : 6;

    const shouldUpsell = currentSpeed <= 100 && monthsActive >= 6;
    const suggestedPlan = currentSpeed <= 50 ? '200MB' : currentSpeed <= 100 ? '200MB' : '300MB';
    const potencialDiscount = 10; // %

    return {
      client,
      shouldUpsell,
      currentPlan: client.plan,
      suggestedPlan,
      potencialDiscount,
      reason: currentSpeed <= 50 
        ? 'Plano básico, cliente ativo há muito tempo' 
        : 'Cliente fiel, potencial de upgrade'
    };
  }

  // Enviar oferta de upsell
  async sendUpsellOffer(client, analysis) {
    const message = `🚀 *Oferta especial pra você, ${client.name}!*

Você está usando seu plano de ${analysis.currentPlan} e percebemos que merece mais!

*Plano sugerido:* ${analysis.suggestedPlan}
*Preço:* Same ou menos! 😱

*Benefícios:*
✅ WiFi mais rápido pra toda família
✅ Menos buffering, mais streaming
✅ Melhor experiência em home office

*Condição especial pra você:*
🎁 ${analysis.potencialDiscount}% de desconto por 3 meses

Quer conhecer? Responda *SIM* que um consultor entra em contato!`;

    try {
      await sendWhatsAppMessage(client.phone, message);
      logger.info('Oferta de upsell enviada', { client: client.name });
      return true;
    } catch (error) {
      logger.error('Erro ao enviar upsell', { error: error.message });
      return false;
    }
  }

  // Enviar para todos os candidatos
  async sendBulkUpsell() {
    const candidates = await this.analyzeClientsForUpsell();
    let sent = 0;

    for (const analysis of candidates) {
      const success = await this.sendUpsellOffer(analysis.client, analysis);
      if (success) sent++;
      await new Promise(resolve => setTimeout(resolve, 2000)); // 2s delay
    }

    logger.info('Upsell em massa enviado', { candidates: candidates.length, sent });
    return { total: candidates.length, sent };
  }
}

/**
 * ============================================
 * AUTOMATION 10: Alerta de Competitor
 * ============================================
 * Monitora redes sociais e Reclame Aqui
 */
class CompetitorAlert {
  
  // Webhook para receber alertas de redes sociais
  async onSocialMention(clientPhone, source, mention) {
    const client = loadClients().find(c => 
      c.phone.includes(clientPhone) || clientPhone.includes(c.phone.replace(/\D/g, ''))
    );

    if (!client) return;

    // Notificar time de retention
    if (RETENTION_TEAM_PHONE) {
      const message = `⚠️ *ALERTA COMPETITOR*

*Cliente:* ${client.name}
*Fonte:* ${source}
*Menção:* ${mention}

📍 *Ação necessária antes que seja tarde!*
Verificar se há alguma oferta de concorrente.`;

      try {
        await sendWhatsAppMessage(RETENTION_TEAM_PHONE, message);
        logger.info('Alerta de competitor enviado', { client: client.name, source });
      } catch (error) {
        logger.error('Erro ao enviar alerta competitor', { error: error.message });
      }
    }

    // Opcional: enviar mensagem pro cliente
    await this.sendRetentionMessage(client);
  }

  async sendRetentionMessage(client) {
    const message = `💜 *Olá, ${client.name}!*

Percebemos que você mencionou algo sobre nós nas redes sociais.

Sua opinião é muito importante pra gente!

Podemos entrar em contato pra resolver qualquer questão?

Responda *1* pra falar com nossa equipe ou *2* se preferir continuar apenas aqui.

Att,
Equipe de Relacionamento`;

    try {
      await sendWhatsAppMessage(client.phone, message);
    } catch (error) {
      logger.error('Erro ao enviar mensagem retention', { error: error.message });
    }
  }
}

// Instâncias globais
const paymentFailureAlert = new PaymentFailureAlert();
const loyaltyMessages = new LoyaltyMessages();
const monthlyQualityReport = new MonthlyQualityReport();
const proactiveUpsell = new ProactiveUpsell();
const competitorAlert = new CompetitorAlert();

module.exports = {
  paymentFailureAlert,
  loyaltyMessages,
  monthlyQualityReport,
  proactiveUpsell,
  competitorAlert
};
