import type { ProviderEvent } from './types';

export function createProviderEvents<Provider, Events extends Record<ProviderEvent, unknown[]>>(getProvider: () => Provider) {
  type Listener<Args extends unknown[] = unknown[]> = (this: Provider, ...args: Args) => void;
  const listeners = new Map<ProviderEvent, Listener[]>();

  return {
    on<Event extends ProviderEvent>(event: Event, listener: Listener<Events[Event]>): Provider {
      if (typeof listener !== 'function') throw new TypeError('The listener must be a function.');
      const callbacks = listeners.get(event) ?? [];
      callbacks.push(listener as Listener);
      listeners.set(event, callbacks);
      return getProvider();
    },
    removeListener<Event extends ProviderEvent>(event: Event, listener: Listener<Events[Event]>): Provider {
      if (typeof listener !== 'function') throw new TypeError('The listener must be a function.');
      const callbacks = listeners.get(event);
      const index = callbacks?.lastIndexOf(listener as Listener) ?? -1;
      if (callbacks && index >= 0) {
        callbacks.splice(index, 1);
        if (callbacks.length === 0) listeners.delete(event);
      }
      return getProvider();
    },
    removeAllListeners(event?: ProviderEvent): Provider {
      if (event === undefined) listeners.clear();
      else listeners.delete(event);
      return getProvider();
    },
    emit<Event extends ProviderEvent>(event: Event, ...args: Events[Event]): boolean {
      const callbacks = listeners.get(event)?.slice() ?? [];
      const provider = getProvider();
      for (const callback of callbacks) {
        try {
          callback.apply(provider, args);
        } catch (error) {
          setTimeout(() => {
            throw error;
          }, 0);
        }
      }
      return callbacks.length > 0;
    },
  };
}
