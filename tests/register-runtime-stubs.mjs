import { register } from 'node:module';

register('./runtime-stub-loader.mjs', import.meta.url);
