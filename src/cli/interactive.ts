import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Ask one question on the terminal and resolve with the answer line. */
export function terminalPrompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return new Promise((resolve) => {
    let answered = false;
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      resolve(answer);
    });
    // Ctrl-D or Ctrl-C closes the interface without an answer: treat it as "quit".
    rl.on('close', () => {
      if (!answered) resolve('q');
    });
  });
}

/**
 * Open a file in the user's editor and wait for it to close. `editor` may
 * carry arguments ("code --wait"), so it runs through the shell with the
 * path quoted.
 */
export function spawnEditor(editor: string, file: string): Promise<void> {
  const quoted = process.platform === 'win32' ? `"${file}"` : `'${file.replace(/'/g, `'\\''`)}'`;
  return new Promise((resolve, reject) => {
    const child = spawn(`${editor} ${quoted}`, { stdio: 'inherit', shell: true });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`The editor "${editor}" exited with code ${code ?? 'unknown'}.`));
    });
  });
}
