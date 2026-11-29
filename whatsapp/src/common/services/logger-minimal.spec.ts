import { LogLevel } from './logger.service';
import { minimalConsoleEnabled, minimalConsoleKeeps } from './logger.service';

describe('minimal console mode (LOG_MINIMAL)', () => {
  it('is off unless the flag is truthy', () => {
    expect(minimalConsoleEnabled({})).toBe(false);
    expect(minimalConsoleEnabled({ LOG_MINIMAL: 'false' })).toBe(false);
    expect(minimalConsoleEnabled({ LOG_MINIMAL: '1' })).toBe(true);
    expect(minimalConsoleEnabled({ LOG_MINIMAL: ' TRUE ' })).toBe(true);
  });

  it('keeps the boot line and the whole API-key banner', () => {
    expect(minimalConsoleKeeps(LogLevel.INFO, 'Bootstrap', 'OpenWA is running on: http://localhost:3002')).toBe(true);
    expect(minimalConsoleKeeps(LogLevel.INFO, 'AuthService', 'Welcome to OpenWA - WhatsApp API Gateway')).toBe(true);
    expect(minimalConsoleKeeps(LogLevel.INFO, 'AuthService', '')).toBe(true);
    expect(minimalConsoleKeeps(LogLevel.INFO, 'AuthService', 'API Key:')).toBe(true);
    expect(minimalConsoleKeeps(LogLevel.INFO, 'AuthService', 'owa_k1_e… (full key in data/.api-key)')).toBe(true);
  });

  it('keeps every error but drops warnings, lifecycle and route-mapping lines', () => {
    expect(minimalConsoleKeeps(LogLevel.ERROR, 'ExceptionHandler', 'Internal server error')).toBe(true);
    expect(minimalConsoleKeeps(LogLevel.ERROR, 'Bootstrap', 'Port 3002 is already in use')).toBe(true);
    expect(minimalConsoleKeeps(LogLevel.WARN, 'DockerService', 'Docker not available')).toBe(false);
    expect(minimalConsoleKeeps(LogLevel.INFO, 'RouterExplorer', 'Mapped {/api/sessions, GET} route')).toBe(false);
    expect(minimalConsoleKeeps(LogLevel.INFO, 'InstanceLoader', 'TypeOrmModule dependencies initialized')).toBe(false);
    expect(minimalConsoleKeeps(LogLevel.INFO, 'SessionEngineLifecycle', 'Session ready')).toBe(false);
    expect(minimalConsoleKeeps(LogLevel.DEBUG, 'Bootstrap', 'anything')).toBe(false);
  });
});
