/** Vite replaces its whole deny list when configured. Keep the default patterns
 * and protect the project's untracked reference and private audio files. */
export const DEV_FS_DENY = [
  '.env',
  '.env.*',
  '*.{crt,pem,key,p12,pfx,cer,der}',
  '.npmrc',
  '.yarnrc.yml',
  '**/.git/**',
  '**/voice-samples',
  '**/voice-samples/**',
  '**/sound/audio',
  '**/sound/audio/**',
];
