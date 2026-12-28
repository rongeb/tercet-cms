// Starts the real server. Windows does not pass SIGTERM on to a program: closing the standard input replaces it.
process.stdin.once('end', () => { process.emit('SIGTERM', 'SIGTERM') }).resume()
await import('../../src/server.ts')
