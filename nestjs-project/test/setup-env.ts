// Tests use their own queue prefix: the `video-worker` container listens to the
// default one and would otherwise take the jobs created by the suites.
process.env.QUEUE_PREFIX = 'streamtube-test';

// Tests run inside the Compose network and follow the URLs given to clients, so
// the public storage host must be the one reachable from the container.
process.env.STORAGE_PUBLIC_ENDPOINT = process.env.STORAGE_ENDPOINT;
