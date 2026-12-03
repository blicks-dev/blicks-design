import type { Site } from '../shared/types';
import { ConnectSite } from './connect-site';
import { Wp, type SiteApi } from './wp';

/** The daemon's calls for a site: through Blicks Connect's abilities, or Blicks' REST routes. */
export function apiFor( site: Pick<Site, 'url' | 'username' | 'kind'>, password: string ): SiteApi {
	return 'connect' === site.kind ? new ConnectSite( site, password ) : new Wp( site, password );
}
