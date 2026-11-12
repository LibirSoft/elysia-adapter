export interface RawResponse {
  status: number;
  head: string;
  body: string;
}

export async function rawGet(port: number, target: string, host = 'localhost'): Promise<RawResponse> {
  const chunks: Buffer[] = [];

  await new Promise<void>((resolve, reject) => {
    Bun.connect({
      hostname: '127.0.0.1',
      port,
      socket: {
        open(socket) {
          socket.write(`GET ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
        },
        data(_socket, data) {
          chunks.push(Buffer.from(data));
        },
        close() {
          resolve();
        },
        error(_socket, error) {
          reject(error);
        },
      },
    }).catch(reject);
  });

  const raw = Buffer.concat(chunks).toString();
  const split = raw.indexOf('\r\n\r\n');

  return {
    status: Number(raw.split(' ')[1]),
    head: split === -1 ? raw : raw.slice(0, split),
    body: split === -1 ? '' : raw.slice(split + 4),
  };
}
