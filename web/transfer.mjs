const chunkSize = 16_384;
const batchSize = 16;
const validId = /^[a-f0-9-]{36}$/;
const validName = name => typeof name === 'string' && name.length > 0 && name.length <= 160 &&
  !/[<>:"/\\|?*\p{C}]/u.test(name) && !/^(\.|\.\.|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name);

async function saveAs(name) {
  if (window.desk) {
    const id = await window.desk.openFileSink(name);
    return id && {
      write: bytes => window.desk.writeFileSink(id, new Uint8Array(bytes)),
      close: () => window.desk.closeFileSink(id, true),
      abort: () => window.desk.closeFileSink(id, false)
    };
  }
  if (!window.showSaveFilePicker) throw new Error('Receiving files here requires Chromium or the ReDesk Windows app.');
  const handle = await window.showSaveFilePicker({ suggestedName: name });
  return handle.createWritable();
}

export class Transfers {
  constructor(channel, render) {
    this.channel = channel;
    this.render = render;
    this.closed = false;
    this.queue = Promise.resolve();
    this.queuedBytes = 0;
    channel.binaryType = 'arraybuffer';
    channel.onmessage = event => {
      const size = typeof event.data === 'string' ? event.data.length * 2 : event.data.byteLength;
      this.queuedBytes += size;
      if (this.queuedBytes > 2 * chunkSize * batchSize) return this.close('The sender exceeded the transfer window.');
      this.queue = this.queue.then(async () => {
        if (!this.closed) await this.receive(event.data);
      }).catch(() => this.close('File transfer stopped.')).finally(() => { this.queuedBytes -= size; });
    };
    channel.onclose = () => this.close('File transfer disconnected.');
  }

  send(message) {
    if (this.channel.readyState !== 'open') throw new Error('File channel is still connecting.');
    this.channel.send(JSON.stringify(message));
  }

  offer(file) {
    if (this.outgoing) throw new Error('Wait for the current transfer to complete.');
    if (!validName(file.name)) throw new Error('Rename this file before sending it.');
    const id = crypto.randomUUID();
    this.send({ type: 'offer', id, name: file.name, size: file.size });
    this.outgoing = { id, file, offset: 0 };
    this.render('Waiting for the other person to accept ' + file.name + '.');
  }

  async accept() {
    const transfer = this.incoming;
    if (!transfer || transfer.sink || transfer.picking) return;
    transfer.picking = true;
    try {
      const sink = await saveAs(transfer.name);
      if (this.closed || this.incoming !== transfer) return sink?.abort();
      if (!sink) return this.decline();
      transfer.sink = sink;
      this.send({ type: 'more', id: transfer.id });
      this.render('Receiving ' + transfer.name + '…');
    } catch (error) {
      this.decline(error.name === 'AbortError' ? 'Save canceled.' : error.message);
    }
  }

  decline(reason = 'File declined.') {
    if (!this.incoming) return;
    const transfer = this.incoming;
    this.incoming = null;
    void transfer.sink?.abort().catch(() => {});
    if (this.channel.readyState === 'open') this.send({ type: 'decline', id: transfer.id });
    this.render(reason);
  }

  async receive(data) {
    if (data instanceof ArrayBuffer) {
      const transfer = this.incoming;
      if (!transfer?.sink || data.byteLength < 1 || data.byteLength > chunkSize ||
          transfer.offset + data.byteLength > transfer.size || transfer.count >= batchSize)
        throw new Error('Unexpected file data.');
      await transfer.sink.write(data);
      transfer.offset += data.byteLength;
      transfer.count++;
      if (transfer.count === batchSize && transfer.offset < transfer.size) {
        transfer.count = 0;
        this.send({ type: 'more', id: transfer.id });
        this.render('Receiving ' + transfer.name + ' · ' + Math.floor(100 * transfer.offset / transfer.size) + '%');
      }
      return;
    }
    if (data.length > 1024) return;
    const message = JSON.parse(data);
    if (!message || !validId.test(message.id || '')) return;
    if (message.type === 'offer') {
      if (this.incoming || !validName(message.name) || !Number.isSafeInteger(message.size) || message.size < 0) {
        this.send({ type: 'decline', id: message.id });
        return;
      }
      this.incoming = { id: message.id, name: message.name, size: message.size, offset: 0, count: 0 };
      const size = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(message.size / 1024);
      this.render(message.name + ' · ' + size + ' KB', true);
      return;
    }
    if (message.type === 'finish' && this.incoming?.id === message.id) {
      const transfer = this.incoming;
      if (!transfer.sink || transfer.offset !== transfer.size) throw new Error('Incomplete transfer.');
      await transfer.sink.close();
      this.incoming = null;
      this.send({ type: 'saved', id: message.id });
      this.render('Saved ' + transfer.name + '.');
      return;
    }
    if (this.outgoing?.id !== message.id) return;
    const transfer = this.outgoing;
    if (message.type === 'decline' || (message.type === 'saved' && transfer.offset === transfer.file.size)) {
      this.outgoing = null;
      this.render(message.type === 'saved' ? 'Sent ' + transfer.file.name + '.' : 'The recipient declined the file.');
    }
    if (message.type === 'more' && !transfer.finished) {
      for (let index = 0; index < batchSize && transfer.offset < transfer.file.size; index++) {
        const bytes = await transfer.file.slice(transfer.offset, transfer.offset + chunkSize).arrayBuffer();
        if (this.closed || this.outgoing !== transfer) return;
        this.channel.send(bytes);
        transfer.offset += bytes.byteLength;
      }
      if (transfer.offset === transfer.file.size) {
        transfer.finished = true;
        this.send({ type: 'finish', id: message.id });
      }
      this.render('Sending ' + transfer.file.name + ' · ' +
        (transfer.file.size ? Math.floor(100 * transfer.offset / transfer.file.size) : 100) + '%');
    }
  }

  close(reason = 'File transfer ended.') {
    if (this.closed) return;
    this.closed = true;
    const incoming = this.incoming;
    this.incoming = this.outgoing = null;
    void incoming?.sink?.abort().catch(() => {});
    this.channel.close();
    this.render(reason);
  }
}
