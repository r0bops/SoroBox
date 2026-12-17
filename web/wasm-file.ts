import { app } from './ui';

export function pickWasmFile(onFile: (file: File) => void): void {
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.wasm';
  picker.onchange = () => {
    const file = picker.files?.[0];
    if (file) onFile(file);
  };
  picker.click();
}

export function enableWasmDrop(onFile: (file: File) => void): void {
  app.ondragover = (event) => event.preventDefault();
  app.ondrop = (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file) onFile(file);
  };
}
