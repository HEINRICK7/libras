import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { AudioCaptureService } from '../audioCapture';
import { audioIpcService } from '../ipc';

describe('AudioCaptureService', () => {
  const originalNavigator = global.navigator;

  beforeEach(() => {
    const fakeStream: MediaStream = {
      getTracks: () => [
        {
          stop: vi.fn()
        } as unknown as MediaStreamTrack
      ]
    } as MediaStream;

    global.navigator = {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'default', label: 'Padrão' },
          { kind: 'audioinput', deviceId: 'mic-1', label: 'Mic USB' },
          { kind: 'videoinput', deviceId: 'cam-1', label: 'Câmera' }
        ])
      }
    } as unknown as Navigator;

    vi.spyOn(audioIpcService, 'listSystemSources').mockResolvedValue([
      { id: 'screen:0:0', name: 'Tela inteira' }
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    global.navigator = originalNavigator;
  });

  it('enumerateDevices combina fontes do sistema e microfones', async () => {
    const service = new AudioCaptureService();
    const devices = await service.enumerateDevices();

    expect(audioIpcService.listSystemSources).toHaveBeenCalledTimes(1);
    expect(global.navigator.mediaDevices.enumerateDevices).toHaveBeenCalledTimes(1);
    expect(devices).toHaveLength(3);

    const [system] = devices;
    expect(system.kind).toBe('system');
    expect(system.isDefault).toBe(true);

    const microphone = devices.find((device) => device.kind === 'microphone' && device.id === 'mic-1');
    expect(microphone?.label).toBe('Mic USB');
  });

  it('enumerateDevices propaga erro quando permissão negada', async () => {
    const service = new AudioCaptureService();
    (global.navigator.mediaDevices.getUserMedia as unknown as vi.Mock).mockRejectedValueOnce(new Error('Denied'));

    await expect(service.enumerateDevices()).rejects.toThrow('Permissão de microfone negada ou indisponível.');
  });
});
