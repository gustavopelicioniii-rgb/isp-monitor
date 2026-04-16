const axios = require('axios');
const logger = require('./logger');

// Configurações da API do WhatsApp
const WHATSAPP_API_URL = process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v18.0';
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;

// Headers para API do WhatsApp Business
const headers = {
  'Authorization': `Bearer ${ACCESS_TOKEN}`,
  'Content-Type': 'application/json'
};

/**
 * Enviar mensagem via WhatsApp Business API
 */
async function sendWhatsAppMessage(phone, message) {
  if (!PHONE_NUMBER_ID || !ACCESS_TOKEN) {
    logger.warn('WhatsApp API não configurada. Mensagem não enviada.', { phone });
    logger.info('Configure WHATSAPP_PHONE_NUMBER_ID e WHATSAPP_ACCESS_TOKEN no .env');
    return { success: false, error: 'WhatsApp API not configured' };
  }

  // Limpar telefone (só números)
  const cleanPhone = phone.replace(/\D/g, '');
  
  // Adicionar código do país se não tiver (assumindo Brasil +55)
  const formattedPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;

  try {
    const payload = {
      messaging_product: 'whatsapp',
      to: formattedPhone,
      type: 'text',
      text: {
        preview_url: false,
        body: message
      }
    };

    const response = await axios.post(
      `${WHATSAPP_API_URL}/${PHONE_NUMBER_ID}/messages`,
      payload,
      { headers }
    );

    logger.info('Mensagem WhatsApp enviada', { 
      phone: formattedPhone, 
      messageId: response.data.messages?.[0]?.id 
    });

    return { success: true, messageId: response.data.messages?.[0]?.id };
  } catch (error) {
    const errorMsg = error.response?.data?.error?.message || error.message;
    logger.error('Erro ao enviar WhatsApp', { 
      phone: formattedPhone, 
      error: errorMsg 
    });
    throw new Error(`WhatsApp API Error: ${errorMsg}`);
  }
}

/**
 * Enviar mensagem com imagem
 */
async function sendWhatsAppImage(phone, imageUrl, caption) {
  if (!PHONE_NUMBER_ID || !ACCESS_TOKEN) {
    logger.warn('WhatsApp API não configurada');
    return { success: false };
  }

  const cleanPhone = phone.replace(/\D/g, '');
  const formattedPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;

  try {
    const payload = {
      messaging_product: 'whatsapp',
      to: formattedPhone,
      type: 'image',
      image: {
        link: imageUrl,
        caption: caption
      }
    };

    const response = await axios.post(
      `${WHATSAPP_API_URL}/${PHONE_NUMBER_ID}/messages`,
      payload,
      { headers }
    );

    logger.info('Imagem WhatsApp enviada', { phone: formattedPhone });

    return { success: true, messageId: response.data.messages?.[0]?.id };
  } catch (error) {
    logger.error('Erro ao enviar imagem WhatsApp', { error: error.message });
    throw error;
  }
}

/**
 * Enviar mensagem em lote (broadcast)
 */
async function sendBulkWhatsAppMessage(clients, message) {
  const results = {
    sent: [],
    failed: []
  };

  for (const client of clients) {
    try {
      await sendWhatsAppMessage(client.phone, message);
      results.sent.push(client.phone);
    } catch (error) {
      results.failed.push({ phone: client.phone, error: error.message });
    }
    
    // Pequeno delay entre mensagens para evitar rate limit
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  logger.info('Broadcast finalizado', { 
    total: clients.length, 
    sent: results.sent.length, 
    failed: results.failed.length 
  });

  return results;
}

/**
 * Enviar template de mensagem
 */
async function sendWhatsAppTemplate(phone, templateName, components) {
  if (!PHONE_NUMBER_ID || !ACCESS_TOKEN) {
    logger.warn('WhatsApp API não configurada');
    return { success: false };
  }

  const cleanPhone = phone.replace(/\D/g, '');
  const formattedPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;

  try {
    const payload = {
      messaging_product: 'whatsapp',
      to: formattedPhone,
      type: 'template',
      template: {
        name: templateName,
        language: {
          code: 'pt_BR'
        },
        components: components || []
      }
    };

    const response = await axios.post(
      `${WHATSAPP_API_URL}/${PHONE_NUMBER_ID}/messages`,
      payload,
      { headers }
    );

    logger.info('Template WhatsApp enviado', { phone: formattedPhone, template: templateName });

    return { success: true, messageId: response.data.messages?.[0]?.id };
  } catch (error) {
    logger.error('Erro ao enviar template WhatsApp', { error: error.message });
    throw error;
  }
}

/**
 * Verificar status de uma mensagem enviada
 */
async function getMessageStatus(messageId) {
  if (!PHONE_NUMBER_ID || !ACCESS_TOKEN) {
    return null;
  }

  try {
    const response = await axios.get(
      `${WHATSAPP_API_URL}/${PHONE_NUMBER_ID}/messages/${messageId}`,
      { headers }
    );

    return response.data;
  } catch (error) {
    logger.error('Erro ao verificar status da mensagem', { error: error.message });
    return null;
  }
}

/**
 * Validar token da API
 */
async function validateAccessToken() {
  if (!ACCESS_TOKEN) {
    return { valid: false, error: 'Token não configurado' };
  }

  try {
    await axios.get(
      `${WHATSAPP_API_URL}/me`,
      { headers }
    );
    return { valid: true };
  } catch (error) {
    return { valid: false, error: error.response?.data?.error?.message || error.message };
  }
}

module.exports = {
  sendWhatsAppMessage,
  sendWhatsAppImage,
  sendBulkWhatsAppMessage,
  sendWhatsAppTemplate,
  getMessageStatus,
  validateAccessToken
};
