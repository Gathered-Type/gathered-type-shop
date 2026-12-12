import { launch, url, envFile, secret } from './setup/runner.mjs'
launch({
  id: 'shop',
  clear: { BOOTSTRAP_EMAIL: '', BOOTSTRAP_PASSWORD: '' },
  node: 242203,
  marker: 'src/site-pack/installation-required.json',
  guard: ['media'],
  ports: { web: 3210, db: 55432, mail: 18025, smtp: 11025 },
  options: ['email', 'locale'],
  locales: ['en', 'km', 'es'],
  tools: ['pnpm'],
  compose: ['-f', 'compose.yaml'],
  configure({ web, db, mail, smtp }, { email = 'admin@localhost.test', locale = 'en' }) {
    const password = secret()
    envFile(
      '.env',
      {
        SHOP_DB_PORT: db,
        SHOP_DB_PASSWORD: password,
        DATABASE_URL: 'postgres://shop:' + password + '@127.0.0.1:' + db + '/shop',
        APP_ENV: 'local',
        APP_URL: url(web),
        PAYMENT_PROVIDER: 'mock',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: smtp,
        SHOP_MAIL_PORT: mail,
        SHOP_STOREFRONT_LOCALES: locale === 'es' ? 'es' : '',
        SHOP_STOREFRONT_DEFAULT: locale,
        PAYLOAD_SECRET: secret(),
        JOB_TOKEN: secret(),
        BOOTSTRAP_EMAIL: email,
        BOOTSTRAP_PASSWORD: secret(),
      },
      '.env.example',
    )
  },
  install: (run) => run('Installing Shop', ['pnpm', 'install', '--frozen-lockfile']),
  async prepare({ run }) {
    for (const task of ['release', 'seed', 'pos:build']) await run(task, ['pnpm', task])
  },
  start: ({ run, ports }) =>
    run('Starting Shop', ['pnpm', 'exec', 'next', 'dev', '-H', '127.0.0.1', '-p', String(ports.web)], {
      service: true,
    }),
  checks: ({ web, mail }) => [
    ['Live', web, '/shop-api/health/live'],
    ['Ready', web, '/shop-api/health/ready'],
    ['Store', web, '/'],
    ['Staff', web, '/staff'],
    ['POS', web, '/pos/index.html'],
    ['Local mail', mail, '/'],
  ],
  next: 'Sign in at Staff using BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD in your local .env. Change that password in Staff. Only mock payments and local mail are configured.',
})
