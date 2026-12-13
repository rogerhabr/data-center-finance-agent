import { EventEmitter } from 'node:events';
import type { VercelResponse } from '@vercel/node';

/**
 * A response that records what a route writes, JSON or an event stream, and can be closed
 * part way through like a phone losing its connection.
 */
export class FakeResponse extends EventEmitter {
  statusCode = 200;
  headers: Record<string, string> = {};
  chunks: string[] = [];
  writableEnded = false;
  body: unknown = null;
  /** Closes the connection after this many events have been written. */
  closeAfterEvents: number | null = null;

  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }
  flushHeaders(): void {}
  send(payload: string): this {
    this.body = JSON.parse(payload);
    this.writableEnded = true;
    return this;
  }
  write(chunk: string): boolean {
    this.chunks.push(chunk);
    if (this.closeAfterEvents !== null && this.events().length >= this.closeAfterEvents) {
      this.closeAfterEvents = null;
      this.emit('close');
    }
    return true;
  }
  end(): void {
    this.writableEnded = true;
    this.emit('close');
  }
  /** Every `data:` event written, with its sequence number. Heartbeats are counted apart. */
  events(): Array<{ seq: number | null; event: Record<string, unknown> }> {
    return parseStream(this.chunks.join(''));
  }
  heartbeats(): number {
    return this.chunks.filter((c) => c.startsWith(': alive')).length;
  }
  asResponse(): VercelResponse {
    return this as unknown as VercelResponse;
  }
}

export function parseStream(raw: string): Array<{ seq: number | null; event: Record<string, unknown> }> {
  const out: Array<{ seq: number | null; event: Record<string, unknown> }> = [];
  for (const block of raw.split('\n\n')) {
    let seq: number | null = null;
    let data: string | null = null;
    for (const line of block.split('\n')) {
      if (line.startsWith('id: ')) seq = Number(line.slice(4));
      if (line.startsWith('data: ')) data = line.slice(6);
    }
    if (data !== null) out.push({ seq, event: JSON.parse(data) as Record<string, unknown> });
  }
  return out;
}
