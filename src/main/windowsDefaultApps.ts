import { spawnSync } from 'node:child_process';

type RegistryValueType = 'REG_SZ' | 'REG_NONE';

type RegistryValue = {
  key: string;
  name?: string;
  type: RegistryValueType;
  data: string;
};

function addRegistryValue(value: RegistryValue) {
  const args = ['add', value.key];
  if (value.name && value.name.length > 0) {
    args.push('/v', value.name);
  } else {
    args.push('/ve');
  }
  args.push('/t', value.type, '/d', value.data, '/f');
  const result = spawnSync('reg.exe', args, {
    windowsHide: true,
    stdio: 'ignore',
  });
  return result.status === 0;
}

export function ensureWindowsMailClientRegistration(
  appName: string,
  executablePath: string,
  description = 'Desktop workspace for Proton Mail and Gmail.',
) {
  if (process.platform !== 'win32') {
    return false;
  }
  const normalizedAppName = String(appName ?? '').trim();
  const normalizedExecutablePath = String(executablePath ?? '').trim();
  if (!normalizedAppName || !normalizedExecutablePath) {
    return false;
  }

  const clientKey = `HKCU\\Software\\Clients\\Mail\\${normalizedAppName}`;
  const capabilitiesPath = `Software\\Clients\\Mail\\${normalizedAppName}\\Capabilities`;
  const capabilitiesKey = `${clientKey}\\Capabilities`;
  const progId = 'ProtonMailCompanion.mailto';
  const openCommand = `"${normalizedExecutablePath}" "%1"`;
  const defaultIcon = `"${normalizedExecutablePath}",0`;
  const entries: RegistryValue[] = [
    { key: clientKey, type: 'REG_SZ', data: normalizedAppName },
    { key: `${clientKey}\\DefaultIcon`, type: 'REG_SZ', data: defaultIcon },
    { key: `${clientKey}\\shell\\open\\command`, type: 'REG_SZ', data: openCommand },
    { key: capabilitiesKey, name: 'ApplicationName', type: 'REG_SZ', data: normalizedAppName },
    { key: capabilitiesKey, name: 'ApplicationDescription', type: 'REG_SZ', data: description },
    { key: `${capabilitiesKey}\\URLAssociations`, name: 'mailto', type: 'REG_SZ', data: progId },
    { key: 'HKCU\\Software\\RegisteredApplications', name: normalizedAppName, type: 'REG_SZ', data: capabilitiesPath },
    { key: `HKCU\\Software\\Classes\\${progId}`, type: 'REG_SZ', data: 'URL:MailTo Protocol' },
    { key: `HKCU\\Software\\Classes\\${progId}`, name: 'URL Protocol', type: 'REG_SZ', data: '' },
    { key: `HKCU\\Software\\Classes\\${progId}`, name: 'FriendlyTypeName', type: 'REG_SZ', data: `${normalizedAppName} MailTo` },
    { key: `HKCU\\Software\\Classes\\${progId}\\DefaultIcon`, type: 'REG_SZ', data: defaultIcon },
    { key: `HKCU\\Software\\Classes\\${progId}\\shell\\open\\command`, type: 'REG_SZ', data: openCommand },
    { key: 'HKCU\\Software\\Classes\\mailto\\OpenWithProgids', name: progId, type: 'REG_NONE', data: '' },
  ];

  let success = true;
  for (const entry of entries) {
    success = addRegistryValue(entry) && success;
  }
  return success;
}
