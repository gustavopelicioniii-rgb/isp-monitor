const logger = require('./logger');

/**
 * Identificar cliente baseado em múltiplos tipos de dados
 */
function identifyClient(data) {
  const { ip, mac, serial, onu_id, customer_id, username } = data;
  
  // Retorna o primeiro identificador disponível
  if (ip) return { type: 'ip', value: ip };
  if (mac) return { type: 'mac', value: mac };
  if (serial) return { type: 'serial', value: serial };
  if (onu_id) return { type: 'onu_id', value: onu_id };
  if (customer_id) return { type: 'customer_id', value: customer_id };
  if (username) return { type: 'username', value: username };
  
  return null;
}

/**
 * Parsear dados de webhook de diferentes formatos de OLTs
 */
function parseWebhookData(data) {
  if (!data || typeof data !== 'object') {
    return null;
  }

  // ============================================
  // FORMATO 1: Alerta simples (status + identificador)
  // ============================================
  if (data.status && (data.ip || data.mac || data.serial)) {
    return {
      type: data.status === 'up' ? 'UP' : 'DOWN',
      identifier: data.ip || data.mac || data.serial,
      identifierType: data.ip ? 'ip' : (data.mac ? 'mac' : 'serial'),
      details: { message: data.message || '' },
      equipment: { type: data.olt_type || 'generic', name: data.olt_name || '' }
    };
  }

  // ============================================
  // FORMATO 2: MikroTik Netwatch
  // ============================================
  if (data.host || data.interface) {
    const isDown = data.status === 'down' || data.status === 'disabled' || data.avail === 'down';
    
    return {
      type: isDown ? 'DOWN' : 'UP',
      identifier: data.host || data.ip || data['{ip}'] || data.mac,
      identifierType: data.host ? 'ip' : (data.mac ? 'mac' : 'ip'),
      details: {
        interface: data.interface,
        host: data.host,
        uptime: data.uptime,
        since: data.since
      },
      equipment: { type: 'mikrotik', name: data.device_name || 'MikroTik' }
    };
  }

  // ============================================
  // FORMATO 3: OLT GPON (Huawei, ZTE, Fiberhome, etc)
  // ============================================
  if (data.onu_id || data.pon_port || data.olt_frame || data.onu_sn) {
    const isDown = data.status === 'down' || data.alarm === 'LOS' || data.status === 'offline';
    
    return {
      type: isDown ? 'DOWN' : 'UP',
      identifier: data.onu_id || data.onu_sn || data.serial,
      identifierType: data.onu_id ? 'onu_id' : 'serial',
      details: {
        pon_port: data.pon_port,
        olt_frame: data.olt_frame,
        slot: data.slot,
        port: data.port,
        alarm: data.alarm,
        distance: data.distance,
        rx_power: data.rx_power,
        tx_power: data.tx_power
      },
      equipment: { 
        type: data.olt_type || 'olt', 
        name: data.olt_name || data.hostname || 'OLT',
        vendor: data.vendor || data.olt_vendor
      }
    };
  }

  // ============================================
  // FORMATO 4: Uptime Robot / Monitoring genérico
  // ============================================
  if (data.url && (data.alert_type || data.status)) {
    const isDown = data.alert_type === 1 || data.status === 'down' || data.status === 0;
    
    return {
      type: isDown ? 'DOWN' : 'UP',
      identifier: data.url || data.ip || data.monitor_id,
      identifierType: data.url ? 'ip' : 'ip',
      details: {
        url: data.url,
        alert_type: data.alert_type,
        monitor_name: data.monitor_name,
        duration: data.duration
      },
      equipment: { type: 'monitoring', name: data.monitor_name || 'Monitor' }
    };
  }

  // ============================================
  // FORMATO 5: NAGIOS / Zabbix / Centro de Ops
  // ============================================
  if (data.service || data.host_name || data.check_command) {
    const isDown = data.service_state === 'CRITICAL' || data.host_state === 'DOWN' || data.state === 1;
    
    return {
      type: isDown ? 'DOWN' : 'UP',
      identifier: data.host_name || data.host || data.ip,
      identifierType: 'ip',
      details: {
        service: data.service,
        check_command: data.check_command,
        output: data.plugin_output || data.output,
        state: data.service_state || data.host_state
      },
      equipment: { type: 'monitoring', name: data.host_name || 'Server' }
    };
  }

  // ============================================
  // FORMATO 6: custom_data (formato flexível)
  // ============================================
  if (data.custom_data || data.extra_data) {
    const extraData = data.custom_data || data.extra_data;
    return parseWebhookData(extraData);
  }

  // ============================================
  // FORMATO 7: Evento com identificador direto
  // ============================================
  if (data.event && (data.ip || data.mac || data.identifier)) {
    const isDown = data.event === 'down' || data.event === 'offline' || data.event === 'lose';
    
    return {
      type: isDown ? 'DOWN' : 'UP',
      identifier: data.ip || data.mac || data.identifier,
      identifierType: data.ip ? 'ip' : (data.mac ? 'mac' : 'identifier'),
      details: data,
      equipment: { type: data.source || 'unknown', name: data.device || 'Device' }
    };
  }

  logger.warn('Formato de webhook não reconhecido', { data: JSON.stringify(data) });
  return null;
}

/**
 * Normalizar endereço MAC
 */
function normalizeMac(mac) {
  if (!mac) return null;
  
  // Remove todos os caracteres não-hex
  let normalized = mac.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
  
  // Formata como XX:XX:XX:XX:XX:XX
  if (normalized.length === 12) {
    return normalized.match(/.{2}/g).join(':');
  }
  
  return mac;
}

/**
 * Validar IP
 */
function isValidIp(ip) {
  if (!ip) return false;
  
  // IPv4
  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  if (ipv4Regex.test(ip)) {
    const parts = ip.split('.');
    return parts.every(part => parseInt(part) <= 255);
  }
  
  // IPv6 (simplificado)
  const ipv6Regex = /^([0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}$/;
  return ipv6Regex.test(ip);
}

module.exports = {
  identifyClient,
  parseWebhookData,
  normalizeMac,
  isValidIp
};
