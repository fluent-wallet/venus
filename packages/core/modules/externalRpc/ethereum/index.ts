import { createMethodMap } from '../methods';
import { ethereumChainMethods } from './chain';
import { ethereumQueries } from './queries';

export const ethereumMethods = createMethodMap(ethereumChainMethods, ethereumQueries);
