const { default: makeWASocket, useSingleFileAuthState, DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser } = require('@adiwajshing/baileys');
const P = require('pino');
const fs = require('fs');
const path = require('path');
const QR = require('qrcode-terminal');
const QRImage = require('qrcode'); // untuk generate PNG/dataURL
const express = require('express');

const DB_FILE = path.resolve('./db.json');
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({ chats: {} }, null, 2));
let DB = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
function saveDB() { fs.writeFileSync(DB_FILE, JSON.stringify(DB, null, 2)); }
function ensureChat(jid) {
  if (!DB.chats[jid]) {
    DB.chats[jid] = { antisharelink: false, antilongtext: false, longtext_threshold: 1000 };
    saveDB();
  }
  return DB.chats[jid];
}

async function startBot() {
  const { state, saveState } = useSingleFileAuthState('./auth_info_multi.json');

  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2,2204,13] }));
  console.log('Baileys version', version);

  const sock = makeWASocket({
    logger: P({ level: 'silent' }),
    printQRInTerminal: false,
    auth: state,
    version
  });

  // Simple express server to serve QR image and status
  const app = express();
  const QR_PNG_PATH = path.resolve('./qr.png');
  app.get('/', (req, res) => {
    const ip = req.headers.host;
    const status = sock?.user ? `Connected as ${sock.user.id}` : 'Not connected yet. QR will appear when needed.';
    res.send(`<html><body><h2>WA Bot QR</h2><p>Status: ${status}</p><img src="/qr.png" alt="qr"><p>Refresh this page when new QR appears.</p></body></html>`);
  });
  app.get('/qr.png', (req, res) => {
    if (fs.existsSync(QR_PNG_PATH)) {
      res.sendFile(QR_PNG_PATH);
    } else {
      res.status(404).send('QR not ready');
    }
  });
  const server = app.listen(process.env.QR_PORT || 3000, () => {
    console.log(`QR server running on http://0.0.0.0:${process.env.QR_PORT || 3000}/`);
  });

  sock.ev.on('creds.update', saveState);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      // tampil ASCII di terminal (jika terminal mendukung)
      try { QR.generate(qr, { small: true }); } catch (e) {}
      // simpan juga sebagai PNG supaya bisa dibuka di browser ponsel
      try {
        await QRImage.toFile(QR_PNG_PATH, qr, { type: 'png', width: 300 });
        console.log(`QR image saved to ${QR_PNG_PATH}. Buka dari ponsel: http://<VPS_IP>:${process.env.QR_PORT || 3000}/`);
      } catch (e) {
        console.error('Gagal menyimpan QR PNG:', e);
      }
    }
    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('connection closed due to', lastDisconnect?.error, ', reconnecting', shouldReconnect);
      if (shouldReconnect) {
        // hapus qr image setelah disconnect (opsional)
        try { if (fs.existsSync(QR_PNG_PATH)) fs.unlinkSync(QR_PNG_PATH); } catch (e) {}
        startBot();
      } else {
        console.log('Logged out. Delete auth_info_multi.json and restart to re-authenticate.');
      }
    } else if (connection === 'open') {
      console.log('Connected');
      // jika sudah tersambung, hapus file QR untuk keamanan
      try { if (fs.existsSync(QR_PNG_PATH)) fs.unlinkSync(QR_PNG_PATH); } catch (e) {}
    }
  });

  // helper to extract simple text
  function extractText(m) {
    if (!m) return '';
    const message = m.message || {};
    const convo = message.conversation || message?.extendedTextMessage?.text || message?.imageMessage?.caption || message?.videoMessage?.caption || message?.buttonsResponseMessage?.selectedButtonId || '';
    return convo.toString();
  }

  async function isGroupAdmin(groupJid, userJid) {
    try {
      const metadata = await sock.groupMetadata(groupJid);
      const participant = metadata.participants.find(p => p.id === userJid);
      if (!participant) return false;
      return participant.admin !== undefined && participant.admin !== null;
    } catch (e) {
      return false;
    }
  }

  sock.ev.on('messages.upsert', async (mUpsert) => {
    try {
      if (mUpsert.type !== 'notify') return;
      for (const m of mUpsert.messages) {
        if (!m.message) continue;
        if (m.key && m.key.remoteJid === 'status@broadcast') continue;
        const remoteJid = m.key.remoteJid;
        const from = m.key.participant || m.key.remoteJid;
        const sender = jidNormalizedUser(from);
        const isGroup = remoteJid && remoteJid.endsWith('@g.us');
        const text = extractText(m).trim();
        if (m.key && m.key.fromMe) continue;

        if (isGroup) ensureChat(remoteJid);
        if (isGroup) {
          const settings = DB.chats[remoteJid];
          if (settings?.antisharelink) {
            const hasLink = /https?:\\/\\//i.test(text) || /wa\\.me\\//i.test(text) || /chat\\.whatsapp\\.com\\//i.test(text);
            if (hasLink) {
              const senderIsAdmin = await isGroupAdmin(remoteJid, sender);
              const meJid = sock.user?.id;
              const botIsAdmin = await isGroupAdmin(remoteJid, jidNormalizedUser(meJid));
              if (botIsAdmin && !senderIsAdmin) {
                try {
                  await sock.groupRemove(remoteJid, [sender]);
                  await sock.sendMessage(remoteJid, { text: `@${sender.split('@')[0]} dikeluarkan karena mengirim link (anti-share).` }, { mentions: [sender] });
                } catch (err) {
                  await sock.sendMessage(remoteJid, { text: `Ditemukan link dari @${sender.split('@')[0]}, namun saya tidak dapat mengeluarkannya.` }, { mentions: [sender] });
                }
              } else {
                await sock.sendMessage(remoteJid, { text: `@${sender.split('@')[0]} dilarang membagikan link di sini.` }, { mentions: [sender] });
              }
              continue;
            }
          }
          if (settings?.antilongtext) {
            const limit = settings.longtext_threshold || 1000;
            if (text.length > limit) {
              const senderIsAdmin = await isGroupAdmin(remoteJid, sender);
              const meJid = sock.user?.id;
              const botIsAdmin = await isGroupAdmin(remoteJid, jidNormalizedUser(meJid));
              if (botIsAdmin && !senderIsAdmin) {
                try {
                  await sock.groupRemove(remoteJid, [sender]);
                  await sock.sendMessage(remoteJid, { text: `@${sender.split('@')[0]} dikeluarkan karena mengirim pesan terlalu panjang.` }, { mentions: [sender] });
                } catch (err) {
                  await sock.sendMessage(remoteJid, { text: `@${sender.split('@')[0]} mengirim pesan terlalu panjang, namun saya tidak dapat mengeluarkannya.` }, { mentions: [sender] });
                }
              } else {
                await sock.sendMessage(remoteJid, { text: `@${sender.split('@')[0]} tolong jangan kirim pesan yang sangat panjang.` }, { mentions: [sender] });
              }
              continue;
            }
          }
        }

        if (text.startsWith('.')) {
          const args = text.trim().split(' ').filter(s => s.length);
          const command = args[0].slice(1).toLowerCase();
          const argRest = args.slice(1);
          async function requireAdmin() {
            if (!isGroup) { await sock.sendMessage(remoteJid, { text: 'Perintah ini hanya untuk grup.' }); return false; }
            const senderIsAdmin = await isGroupAdmin(remoteJid, sender);
            if (!senderIsAdmin) { await sock.sendMessage(remoteJid, { text: 'Hanya admin grup yang boleh menjalankan perintah ini.' }); return false; }
            return true;
          }

          if (command === 'antisharelink') {
            if (!await requireAdmin()) continue;
            const opt = (argRest[0] || '').toLowerCase();
            if (opt === 'on' || opt === 'off') {
              const settings = ensureChat(remoteJid);
              settings.antisharelink = (opt === 'on');
              saveDB();
              await sock.sendMessage(remoteJid, { text: `.antisharelink telah diubah menjadi ${settings.antisharelink ? 'ON' : 'OFF'}` });
            } else {
              await sock.sendMessage(remoteJid, { text: 'Usage: .antisharelink on|off' });
            }
            continue;
          }

          if (command === 'antilongtext') {
            if (!await requireAdmin()) continue;
            const opt = (argRest[0] || '').toLowerCase();
            const threshold = parseInt(argRest[1]) || undefined;
            if (opt === 'on' || opt === 'off') {
              const settings = ensureChat(remoteJid);
              settings.antilongtext = (opt === 'on');
              if (threshold) settings.longtext_threshold = threshold;
              saveDB();
              await sock.sendMessage(remoteJid, { text: `.antilongtext ${settings.antilongtext ? 'ON' : 'OFF'} (threshold: ${settings.longtext_threshold})` });
            } else {
              await sock.sendMessage(remoteJid, { text: 'Usage: .antilongtext on|off [threshold]' });
            }
            continue;
          }

          if (command === 'share') {
            if (!isGroup) { await sock.sendMessage(remoteJid, { text: 'Perintah ini hanya untuk grup.' }); continue; }
            try {
              const metadata = await sock.groupMetadata(remoteJid);
              if (metadata?.inviteCode) {
                const link = `https://chat.whatsapp.com/${metadata.inviteCode}`;
                await sock.sendMessage(remoteJid, { text: `Link grup: ${link}` });
              } else {
                await sock.sendMessage(remoteJid, { text: 'Tidak dapat mengambil invite link. Saya mungkin bukan admin atau link ditolak.' });
              }
            } catch (err) {
              await sock.sendMessage(remoteJid, { text: 'Gagal mengambil info grup.' });
            }
            continue;
          }

          if (command === 'kick') {
            if (!await requireAdmin()) continue;
            let target = null;
            const quoted = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            if (quoted) {
              target = m.message.extendedTextMessage.contextInfo.participant;
            } else if (m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.length) {
              target = m.message.extendedTextMessage.contextInfo.mentionedJid[0];
            } else if (argRest[0]) {
              const raw = argRest[0].replace(/[^0-9]/g, '');
              if (raw) target = `${raw}@s.whatsapp.net`;
            }
            if (!target) { await sock.sendMessage(remoteJid, { text: 'Usage: .kick (reply to user) or .kick @tag or .kick 6281xxxx' }); continue; }
            try {
              await sock.groupRemove(remoteJid, [target]);
              await sock.sendMessage(remoteJid, { text: `@${target.split('@')[0]} telah dikeluarkan.` }, { mentions: [target] });
            } catch (err) {
              await sock.sendMessage(remoteJid, { text: 'Gagal mengeluarkan user. Pastikan saya adalah admin dan target bukan admin.' });
            }
            continue;
          }

          if ((command === 'tag' && argRest[0] === 'all') || command === 'tagall') {
            if (!isGroup) { await sock.sendMessage(remoteJid, { text: 'Perintah ini hanya untuk grup.' }); continue; }
            if (!await requireAdmin()) continue;
            try {
              const metadata = await sock.groupMetadata(remoteJid);
              const participants = metadata.participants.map(p => p.id);
              const CHUNK = 50;
              for (let i = 0; i < participants.length; i += CHUNK) {
                const chunk = participants.slice(i, i + CHUNK);
                const mentionText = chunk.map(j => `@${j.split('@')[0]}`).join(' ');
                await sock.sendMessage(remoteJid, { text: mentionText, mentions: chunk });
              }
            } catch (err) {
              await sock.sendMessage(remoteJid, { text: 'Gagal tag all.' });
            }
            continue;
          }
        }
      }
    } catch (e) {
      console.error('messages.upsert error', e);
    }
  });

  return sock;
}

startBot().catch(err => console.error('start bot err', err));
