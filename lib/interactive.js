// Raw proto interactiveMessage (nativeFlow) — zapo-js tidak punya typed builder
// button/list, jadi payload dirakit sendiri meniru bentuk yang terbukti render
// di elaina-baileys. zapo mengurus stanza + node <biz> companion-nya.
export function quickReplyMessage(text, footer, buttons) {
  return {
    interactiveMessage: {
      body: { text },
      footer: footer ? { text: footer } : undefined,
      nativeFlowMessage: {
        buttons: buttons.slice(0, 3).map((b) => ({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id }),
        })),
        messageVersion: 1,
      },
    },
  };
}

export function listMessage(text, footer, buttonTitle, sections) {
  return {
    interactiveMessage: {
      body: { text },
      footer: footer ? { text: footer } : undefined,
      nativeFlowMessage: {
        buttons: [{
          name: 'single_select',
          buttonParamsJson: JSON.stringify({
            title: buttonTitle,
            sections: sections.map((s) => ({
              title: s.title,
              rows: s.rows.map((r) => ({ title: r.title, description: r.description || '', id: r.id })),
            })),
          }),
        }],
        messageVersion: 1,
      },
    },
  };
}

// Album: zapo tidak punya API album. Kirim media berurutan; klien penerima
// mengelompokkannya jadi album. Caption hanya di item pertama.
export async function sendAlbum(client, jid, items) {
  const sent = [];
  for (const [i, item] of items.slice(0, 30).entries()) {
    sent.push(await client.message.send(jid, {
      type: item.type || 'image',
      media: item.media, // path file lebih hemat RAM daripada Buffer
      mimetype: item.mimetype || 'image/jpeg',
      caption: i === 0 ? item.caption : undefined,
    }));
  }
  return sent;
}

// Poll + reaction: typed builder zapo (terverifikasi di types 1.14.0).
export function pollMessage(name, options, selectableCount = 1) {
  return { type: 'poll', name, options: options.slice(0, 12), selectableCount };
}

export async function react(client, event, emoji) {
  return client.message.send(event.key.remoteJid, { type: 'reaction', emoji, target: event.key });
}

// Edit progress: satu pesan diedit berkala (typed builder zapo).
export async function sendProgress(client, jid, text) {
  const { id } = await client.message.send(jid, text);
  return {
    id,
    async update(next) {
      await client.message.send(jid, next, { editKey: { remoteJid: jid, id, fromMe: true } });
    },
  };
}
