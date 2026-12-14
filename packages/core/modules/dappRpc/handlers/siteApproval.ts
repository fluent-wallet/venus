import type { IAddress } from '@core/services/address';
import type { ApprovalRequest } from '../../approvals';
import { RpcRequestError } from '../errors';
import type { RequestApproval } from '../types';

export type SitePermissionApproval = {
  provider: 'browser';
  origin: string;
  caip2ChainId: string;
} & ({ type: 'connection'; networkLocked?: true } | { type: 'network-switch'; currentAddress: IAddress | null });

export type RequestSitePermission = ReturnType<typeof createSitePermissionRequest>;

/** Only one permission prompt can be pending per origin and provider. */
export function createSitePermissionRequest() {
  const pendingOrigins = new Set<string>();

  return async function requestPermission<TResult, TData = void>(
    requestApproval: RequestApproval,
    approval: ApprovalRequest<TResult, TData> & { request: SitePermissionApproval },
  ): Promise<TResult> {
    const { origin } = approval.request;
    if (pendingOrigins.has(origin)) {
      throw new RpcRequestError({ code: -32002, message: `Request of type 'wallet_requestPermissions' already pending for origin ${origin}. Please wait.` });
    }

    pendingOrigins.add(origin);
    try {
      return await requestApproval(approval);
    } finally {
      pendingOrigins.delete(origin);
    }
  };
}
