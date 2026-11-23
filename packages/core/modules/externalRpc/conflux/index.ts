import { createMethodMap } from '../methods';
import { confluxChainMethods } from './chain';
import { confluxQueries } from './queries';

export const confluxMethods = createMethodMap(confluxChainMethods, confluxQueries);
