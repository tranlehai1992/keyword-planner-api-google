import { exec } from 'node:child_process';

export function openBrowser(url) {
  const platform = process.platform;
  let cmd;
  if (platform === 'win32') {
    cmd = `cmd /c start "" "${url}"`;
  } else if (platform === 'darwin') {
    cmd = `open "${url}"`;
  } else {
    cmd = `xdg-open "${url}"`;
  }
  exec(cmd, (err) => {
    if (err) {
      console.warn(`[Trình duyệt] Không thể mở tự động, vui lòng mở thủ công: ${url}`);
    }
  });
}

export async function probeExistingApp(port) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 700);
  try {
    const resp = await fetch(`http://localhost:${port}/api/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return { running: false };
    const data = await resp.json();
    return { running: data?.app === 'keyword-planner-seo', data };
  } catch {
    clearTimeout(timer);
    return { running: false };
  }
}
