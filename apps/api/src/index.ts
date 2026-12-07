import {ApplicationConfig, RelayApplication} from './application';

export * from './application';

export async function main(options: ApplicationConfig = {}) {
  const app = new RelayApplication(options);
  await app.boot();
  await app.start();

  const url = app.restServer.url;
  console.log(`Server is running at ${url}`);
  console.log(`Try ${url}/ping`);

  return app;
}

if (require.main === module) {
  // Run the application
  const config = {
    rest: {
      port: +(process.env.PORT ?? 3000),
      host:
        process.env.HOST ||
        (process.env.NODE_ENV === 'production' ? '::' : '127.0.0.1'),
      // The `gracePeriodForClose` provides a graceful close for http/https
      // servers with keep-alive clients. The default value is `Infinity`
      // (don't force-close). If you want to immediately destroy all sockets
      // upon stop, set its value to `0`.
      // See https://www.npmjs.com/package/stoppable
      gracePeriodForClose: 5000, // 5 seconds
      openApiSpec: {
        // useful when used with OpenAPI-to-GraphQL to locate your application
        setServersFromRequest: true,
      },
    },
  };
  main(config)
    .then(app => {
      let stopping = false;

      const stop = async () => {
        if (stopping) {
          return;
        }

        stopping = true;
        await app.stop();
      };

      process.once('SIGINT', () => {
        stop().catch(console.error);
      });
      process.once('SIGTERM', () => {
        stop().catch(console.error);
      });
    })
    .catch(err => {
      console.error('Cannot start the application.', err);
      process.exit(1);
    });
}
