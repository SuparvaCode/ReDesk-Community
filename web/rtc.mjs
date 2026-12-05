export class Peer {
  constructor({ role, stream, iceServers, permissions, signal, onState, onStream, onChannel, onMessage, onCode, onInputClose }) {
    this.role = role;
    this.pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
    this.stream = stream;
    this.signal = signal;
    this.onCode = onCode;
    this.onInputClose = onInputClose;
    this.candidates = [];
    this.channels = new Map();
    this.closed = false;

    this.pc.onicecandidate = event => {
      if (event.candidate && !this.closed) signal({ type: 'candidate', candidate: event.candidate.toJSON() });
    };
    this.pc.onconnectionstatechange = () => {
      if (!this.closed) onState(this.pc.connectionState);
    };
    this.pc.ontrack = event => onStream(event.streams[0] || new MediaStream([event.track]));
    if (role === 'host') {
      this.pc.ondatachannel = event => {
        const channel = event.channel;
        if (!['desk', 'pointer', 'files'].includes(channel.label) || this.channels.has(channel.label) ||
            (channel.label === 'pointer' && !permissions.pointer) ||
            (channel.label === 'files' && !permissions.files)) return channel.close();
        this.bind(channel, onChannel, onMessage);
      };
      for (const track of stream.getTracks()) {
        if (track.kind === 'video') track.contentHint = 'detail';
        this.pc.addTrack(track, stream);
      }
    } else {
      this.pc.addTransceiver('video', { direction: 'recvonly' });
      if (permissions.audio) this.pc.addTransceiver('audio', { direction: 'recvonly' });
      this.bind(this.pc.createDataChannel('desk'), onChannel, onMessage);
      if (permissions.pointer) this.bind(this.pc.createDataChannel('pointer', { ordered: false, maxRetransmits: 0 }), onChannel, onMessage);
      if (permissions.files) this.bind(this.pc.createDataChannel('files'), onChannel, onMessage);
    }
  }

  bind(channel, onChannel, onMessage) {
    this.channels.set(channel.label, channel);
    if (channel.label === 'files') onChannel(channel);
    else channel.onmessage = event => {
      if (typeof event.data !== 'string' || event.data.length > 17_000) return;
      try { onMessage(JSON.parse(event.data), channel.label); } catch { /* Ignore malformed peer data. */ }
    };
    if (channel.label === 'desk') channel.onclose = () => this.onInputClose();
  }

  async start() {
    if (this.role !== 'guest') return;
    await this.pc.setLocalDescription(await this.pc.createOffer());
    this.signal({ type: 'description', description: this.pc.localDescription.toJSON() });
  }

  async receive(message) {
    if (this.closed) return;
    if (message.type === 'candidate') {
      if (this.pc.remoteDescription) await this.pc.addIceCandidate(message.candidate);
      else if (this.candidates.length < 256) this.candidates.push(message.candidate);
      return;
    }
    if (message.type !== 'description') return;
    await this.pc.setRemoteDescription(message.description);
    for (const candidate of this.candidates.splice(0)) await this.pc.addIceCandidate(candidate);
    if (this.role === 'host') {
      await this.pc.setLocalDescription(await this.pc.createAnswer());
      this.signal({ type: 'description', description: this.pc.localDescription.toJSON() });
    }
    const local = this.pc.localDescription?.sdp.match(/a=fingerprint:sha-256 ([0-9A-F:]+)/i)?.[1];
    const remote = this.pc.remoteDescription?.sdp.match(/a=fingerprint:sha-256 ([0-9A-F:]+)/i)?.[1];
    if (local && remote) {
      const hash = new DataView(await crypto.subtle.digest('SHA-256', new TextEncoder().encode([local, remote].sort().join('|'))));
      const code = String(hash.getUint32(0) % 1_000_000).padStart(6, '0');
      this.onCode(code.slice(0, 3) + ' ' + code.slice(3));
    }
  }

  send(message, label = 'desk') {
    const channel = this.channels.get(label);
    if (channel?.readyState !== 'open' || (message.type !== 'release' &&
        channel.bufferedAmount > (label === 'pointer' ? 16_384 : 262_144))) return false;
    channel.send(JSON.stringify(message));
    return true;
  }

  dropAudio() {
    for (const sender of this.pc.getSenders()) {
      if (sender.track?.kind === 'audio') {
        sender.track.stop();
        void sender.replaceTrack(null).catch(() => {});
      }
    }
  }

  close() {
    this.closed = true;
    this.pc.close();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
  }
}
