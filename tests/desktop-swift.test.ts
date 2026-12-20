import { describe, expect, test } from "bun:test";
import { DESKTOP_BIN } from "../packages/core/protocol.ts";

describe("Swift 6 Desktop Engine", () => {
  test("cursor_position and ScreenCaptureKit screenshot via --stdio", async () => {
    const proc = Bun.spawn([DESKTOP_BIN, "--stdio"], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    async function readNextLine(timeoutMs = 10000): Promise<any> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const nl = buf.indexOf("\n");
        if (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) return JSON.parse(line);
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("EOF from mac-pilot-desktop");
        buf += decoder.decode(value, { stream: true });
      }
      throw new Error("Desktop engine timeout");
    }

    proc.stdin.write(JSON.stringify({ id: 1, args: { action: "cursor_position" } }) + "\n");
    proc.stdin.flush();
    const pos = await readNextLine();
    expect(pos.ok).toBe(true);
    expect(pos.text).toContain("logical=");

    proc.stdin.write(JSON.stringify({ id: 2, args: { action: "screenshot" } }) + "\n");
    proc.stdin.flush();
    const shot = await readNextLine();
    expect(shot.ok).toBe(true);
    expect(shot.image.width).toBe(1024);
    expect(shot.image.mimeType).toBe("image/jpeg");
    const raw = Buffer.from(shot.image.data, "base64");
    expect(raw[0]).toBe(0xff);
    expect(raw[1]).toBe(0xd8);

    // Concurrent pause -> blocked action -> overlay_status -> resume without stdin deadlock
    proc.stdin.write(JSON.stringify({ id: 3, args: { action: "set_paused", paused: true } }) + "\n");
    proc.stdin.flush();
    const pausedResp = await readNextLine();
    expect(pausedResp.ok).toBe(true);
    expect(pausedResp.paused).toBe(true);

    // Start an action that enters waitIfPaused()
    proc.stdin.write(JSON.stringify({ id: 4, args: { action: "key", text: "shift", screenshot_after: false } }) + "\n");
    // Immediately send overlay_status and set_paused(false) while id=4 is waiting
    proc.stdin.write(JSON.stringify({ id: 5, args: { action: "overlay_status" } }) + "\n");
    proc.stdin.write(JSON.stringify({ id: 6, args: { action: "set_paused", paused: false } }) + "\n");
    proc.stdin.flush();

    const got: Record<number, any> = {};
    for (let i = 0; i < 3; i++) {
      const r = await readNextLine(5000);
      got[r.id] = r;
    }
    expect(got[5].ok).toBe(true);
    expect(got[6].ok).toBe(true);
    expect(got[6].paused).toBe(false);
    // id=4 either resumed and failed on unsupported modifier-only key or succeeded — key thing is it did NOT deadlock 15s
    expect(got[4]).toBeDefined();

    proc.stdin.end();
    proc.kill();
  }, 15000);
});
