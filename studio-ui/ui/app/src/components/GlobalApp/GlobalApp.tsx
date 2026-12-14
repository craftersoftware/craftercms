/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as published by
 * the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ResizeableDrawer from '../ResizeableDrawer/ResizeableDrawer';
import { SidebarFooterHtml } from '../ResizeableDrawer/SidebarFooterHtml';
import { sidebarFirstRowInset, sidebarFooterPadding } from '../ResizeableDrawer/sidebarSpacing';
import {
	createHashRouter,
	createRoutesFromElements,
	Navigate,
	Outlet,
	Route,
	RouterProvider,
	useLocation
} from 'react-router';
import SiteManagement from '../SiteManagement';
import { getLauncherSectionLink, messages as launcherMessages, urlMapping } from '../LauncherSection/utils';
import SkipToMainContent, {
	focusStudioMainContent,
	mainLandmarkSx,
	STUDIO_MAIN_CONTENT_ID
} from '../SkipToMainContent';
import EmptyState from '../EmptyState/EmptyState';
import useMediaQuery from '@mui/material/useMediaQuery';
import { defineMessages, FormattedMessage, useIntl } from 'react-intl';
import { useGlobalAppState } from './GlobalAppContext';
import CrafterCMSLogo from '../../icons/CrafterCMSLogo';
import LoadingState from '../LoadingState/LoadingState';
import LauncherOpenerButton from '../LauncherOpenerButton';
import { useGlobalNavigation } from '../../hooks/useGlobalNavigation';
import { useEnv } from '../../hooks/useEnv';
import GlobalAppToolbar from '../GlobalAppToolbar';
import { GlobalAppShellContext } from './GlobalAppShellContext';
import { GLOBAL_APP_REFLOW_QUERY, GLOBAL_APP_SIDEBAR_ID } from './globalAppReflow';
import Skeleton from '@mui/material/Skeleton';
import { globalMenuMessages } from '../../env/i18n-legacy';
import { GlobalRoutes } from '../../env/routes';
import { studioDocumentTitle } from '../../utils/studioDocumentTitle';
import SystemIcon from '../SystemIcon';
import ApiResponseErrorState from '../ApiResponseErrorState';

const routeWrapper = (module) => ({ ...module, Component: module.default });

const messages = defineMessages({
	globalNavigation: {
		defaultMessage: 'Global navigation'
	}
});

// Site management loaded normally above as it is usually where people first land.
const UserManagement = lazy(() => import('../UserManagement/UserManagement'));
const GroupManagement = () => import('../GroupManagement/GroupManagement').then(routeWrapper);
const AuditManagement = () => import('../AuditManagement/AuditManagement').then(routeWrapper);
const LogLevelManagement = () => import('../LogLevelManagement/LogLevelManagement').then(routeWrapper);
const LogConsole = () => import('../LogConsole/LogConsole').then(routeWrapper);
const GlobalConfigManagement = () => import('../GlobalConfigManagement/GlobalConfigManagement').then(routeWrapper);
const EncryptTool = () => import('../EncryptTool/EncryptTool').then(routeWrapper);
const TokenManagement = () => import('../TokenManagement/TokenManagement').then(routeWrapper);
const AboutCrafterCMSView = () => import('../AboutCrafterCMSView/AboutCrafterCMSView').then(routeWrapper);
const AccountManagement = lazy(() => import('../AccountManagement/AccountManagement'));

export interface GlobalAppProps {
	passwordRequirementsMinComplexity: number;
	footerHtml: string;
}

export function GlobalApp(props: GlobalAppProps) {
	const { passwordRequirementsMinComplexity } = props;
	const globalNavigation = useGlobalNavigation();

	if (!globalNavigation.items) {
		return <LoadingState sxs={{ root: { height: '100%', margin: 0 } }} />;
	}

	const router = createHashRouter(
		createRoutesFromElements(
			<Route path="/" element={<GlobalAppInternal {...props} />}>
				<Route path={GlobalRoutes.Projects} element={<SiteManagement />} />
				{/* Leaving this route for backwards compatibility. Main route is now 'projects' */}
				<Route path="/sites" element={<SiteManagement />} />
				<Route
					path={GlobalRoutes.Users}
					element={<UserManagement passwordRequirementsMinComplexity={passwordRequirementsMinComplexity} />}
				/>
				<Route path={GlobalRoutes.Groups} lazy={GroupManagement} />
				<Route path={GlobalRoutes.Audit} lazy={AuditManagement} />
				<Route path={GlobalRoutes.LogLevel} lazy={LogLevelManagement} />
				<Route path={GlobalRoutes.LogConsole} lazy={LogConsole} />
				<Route path={GlobalRoutes.GlobalConfig} lazy={GlobalConfigManagement} />
				<Route path={GlobalRoutes.EncryptTool} lazy={EncryptTool} />
				<Route path={GlobalRoutes.TokenManagement} lazy={TokenManagement} />
				<Route path={GlobalRoutes.About} lazy={AboutCrafterCMSView} />
				<Route
					path={GlobalRoutes.Settings}
					element={<AccountManagement passwordRequirementsMinComplexity={passwordRequirementsMinComplexity} />}
				/>
				<Route path="/" element={<Navigate to={`${urlMapping[globalNavigation.items[0].id].replace('#', '')}`} />} />
				<Route path="*" element={<RouteNotFound />} />
			</Route>
		)
	);

	return <RouterProvider router={router} />;
}

function RouteNotFound() {
	const { pathname } = useLocation();
	const { formatMessage } = useIntl();
	const pageNotFound = formatMessage({ id: 'globalApp.pageNotFound', defaultMessage: 'Page not found' });
	useEffect(() => {
		document.title = studioDocumentTitle(pageNotFound);
	}, [pageNotFound]);
	return (
		<Box
			sx={{
				display: 'flex',
				flexDirection: 'column',
				height: '100%'
			}}
		>
			<Box component="section" sx={{ margin: '10px 12px 0 auto' }}>
				<LauncherOpenerButton />
			</Box>
			<EmptyState
				sxs={{
					root: {
						height: '100%',
						margin: 0
					}
				}}
				title={pageNotFound}
				titleComponent="h1"
				subtitle={
					<FormattedMessage
						id={'globalApp.routeNotFound'}
						defaultMessage={'Route "{pathname}" not found'}
						values={{ pathname }}
					/>
				}
			/>
		</Box>
	);
}

function globalNavItemSelected(itemId: string, pathname: string): boolean {
	const hash = urlMapping[itemId];
	if (!hash) {
		return false;
	}
	const path = hash.replace(/^#/, '');
	// `/sites` remains as a backwards-compatible alias of Projects.
	return pathname === path || (pathname === '/sites' && path === GlobalRoutes.Projects);
}

function GlobalSidebarNav({ onNavigate }: { onNavigate?(): void }) {
	const { items, error } = useGlobalNavigation();
	const { authoringBase } = useEnv();
	const { pathname } = useLocation();
	const { formatMessage } = useIntl();
	if (error) {
		return <ApiResponseErrorState error={error.response ?? error} />;
	}
	return (
		<List
			disablePadding
			onClick={
				onNavigate
					? (event) => {
							// Modified and non-primary clicks open the link elsewhere. Stay on this page.
							if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
								return;
							}
							const target = event.target;
							if (target instanceof Element && target.closest('a')) {
								onNavigate();
							}
						}
					: undefined
			}
			// Matches where the first Project Tools row starts (header top inset + header margin, 26px by default).
			// On the list, not the drawer, so rows still span the sidebar edges and the selected bar stays flush.
			sx={{ overflow: 'auto', flex: '1 1 auto', minHeight: 0, pt: sidebarFirstRowInset }}
		>
			{/* Placeholder rows while the menu loads. Hidden from assistive tech so they aren't read as empty items. */}
			{!items &&
				[0, 1, 2, 3].map((i) => (
					<ListItem key={i} aria-hidden="true" sx={{ px: 2 }}>
						<Skeleton width="100%" height={36} />
					</ListItem>
				))}
			{items?.map((item) => {
				const selected = globalNavItemSelected(item.id, pathname);
				const label = globalMenuMessages[item.id] ? formatMessage(globalMenuMessages[item.id]) : item.id;
				return (
					<ListItem key={item.id} disablePadding>
						<ListItemButton
							component="a"
							href={getLauncherSectionLink(item.id, authoringBase)}
							selected={selected}
							aria-current={selected ? 'page' : undefined}
						>
							<ListItemIcon>
								<SystemIcon icon={item.icon} svgIconProps={{ fontSize: 'small', color: 'action' }} />
							</ListItemIcon>
							<ListItemText primary={label} />
						</ListItemButton>
					</ListItem>
				);
			})}
			<ListItem disablePadding>
				<ListItemButton component="a" href="https://craftercms.com/docs" target="_blank" rel="noopener noreferrer">
					<ListItemIcon>
						<SystemIcon icon={{ id: 'craftercms.icons.Docs' }} svgIconProps={{ fontSize: 'small', color: 'action' }} />
					</ListItemIcon>
					<ListItemText primary={formatMessage(launcherMessages.docs)} />
				</ListItemButton>
			</ListItem>
		</List>
	);
}

export function GlobalAppInternal(props: GlobalAppProps) {
	const { footerHtml } = props;
	const [width, setWidth] = useState(240);
	const [{ openSidebar }, setState] = useGlobalAppState();
	// Below sm the sidebar is a modal drawer. It starts closed and never reads or writes the
	// desktop preference (craftercms.*.globalAppOpenSidebar), which defaults to open.
	const narrow = useMediaQuery(GLOBAL_APP_REFLOW_QUERY, { noSsr: true });
	const location = useLocation();
	const [narrowSidebarOpen, setNarrowSidebarOpen] = useState(false);
	// Close during render when the route changes, and when the viewport enters this range, so an
	// open desktop sidebar does not come back as a covering drawer. The 404 route has no toggle.
	const [sidebarSnapshot, setSidebarSnapshot] = useState({ narrow, pathname: location.pathname });
	if (sidebarSnapshot.pathname !== location.pathname || (narrow && !sidebarSnapshot.narrow)) {
		setSidebarSnapshot({ narrow, pathname: location.pathname });
		setNarrowSidebarOpen(false);
	} else if (sidebarSnapshot.narrow !== narrow) {
		setSidebarSnapshot({ narrow, pathname: location.pathname });
	}
	const sidebarOpen = narrow ? narrowSidebarOpen : openSidebar;
	const closeNarrowSidebar = useCallback(() => {
		setNarrowSidebarOpen(false);
	}, []);
	// Set from a nav activation. The effect below also focuses main when a route change closes
	// the drawer, because the toggle that opened it unmounts with the previous page and Modal's
	// restore lands on document.body (WCAG 2.4.3). Escape and the backdrop still restore the toggle.
	const focusMainAfterClose = useRef(false);
	const closeNarrowForNavigation = useCallback(() => {
		focusMainAfterClose.current = true;
		setNarrowSidebarOpen(false);
	}, []);
	const narrowPath = useRef(location.pathname);
	const narrowDrawerWasOpen = useRef(false);
	useEffect(() => {
		const routeClosedDrawer = narrowPath.current !== location.pathname && narrow && narrowDrawerWasOpen.current;
		if (focusMainAfterClose.current || routeClosedDrawer) {
			focusMainAfterClose.current = false;
			focusStudioMainContent();
		}
		narrowPath.current = location.pathname;
		narrowDrawerWasOpen.current = narrow && narrowSidebarOpen;
	}, [location.pathname, narrow, narrowSidebarOpen]);
	const toggleSidebar = useCallback(() => {
		if (narrow) {
			setNarrowSidebarOpen((open) => !open);
			return;
		}
		setState?.({ openSidebar: !openSidebar });
	}, [narrow, openSidebar, setState]);
	const shell = useMemo(() => ({ narrow, sidebarOpen, toggleSidebar }), [narrow, sidebarOpen, toggleSidebar]);
	const { items } = useGlobalNavigation();
	const { formatMessage } = useIntl();
	const idByPathLookup = useMemo(
		() =>
			items?.reduce((lookup, item) => {
				lookup[getLauncherSectionLink(item.id, '').replace(/^#/, '')] = item.id;
				return lookup;
			}, {}),
		[items]
	);
	useEffect(() => {
		const path = location.pathname;
		// `/` redirects to the first launcher item. Don't flash a 404 title while that settles.
		if (path === '/') {
			return;
		}
		const id = path === '/sites' ? 'home.globalMenu.sites' : idByPathLookup?.[path];
		const descriptor = id ? globalMenuMessages[id] : undefined;
		if (descriptor) {
			document.title = studioDocumentTitle(formatMessage(descriptor));
		}
	}, [formatMessage, idByPathLookup, location.pathname]);
	const sidebarLabel = formatMessage(launcherMessages.global);
	const dialogLabel = formatMessage(messages.globalNavigation);
	return (
		<GlobalAppShellContext.Provider value={shell}>
			<Paper sx={{ height: '100vh', width: '100%' }} elevation={0}>
				<SkipToMainContent />
				{/* The sidebar comes before main in the DOM so Tab follows the visual order: skip link, sidebar, content. */}
				<ResizeableDrawer
					landmark="nav"
					landmarkLabel={sidebarLabel}
					variant={narrow ? 'temporary' : 'persistent'}
					onClose={closeNarrowSidebar}
					slotProps={{
						paper: {
							id: GLOBAL_APP_SIDEBAR_ID,
							// Temporary drawers are dialogs. Name the dialog apart from the nav inside it
							// ("Global"); the persistent sidebar is not a dialog.
							...(narrow ? { 'aria-label': dialogLabel } : {})
						}
					}}
					sxs={{
						drawerPaper: {
							top: '0'
						},
						drawerBody: {
							height: '100%',
							display: 'flex',
							flexDirection: 'column',
							justifyContent: 'space-between',
							overflow: 'hidden'
						}
					}}
					open={sidebarOpen}
					width={width}
					onWidthChange={setWidth}
				>
					<GlobalSidebarNav onNavigate={narrow && sidebarOpen ? closeNarrowForNavigation : undefined} />
					<Box
						component="footer"
						sx={{
							padding: sidebarFooterPadding,
							textAlign: 'center',
							flexShrink: 0
						}}
					>
						<CrafterCMSLogo width={100} sxs={{ root: { margin: '0 auto 10px auto' } }} />
						<SidebarFooterHtml html={footerHtml} />
					</Box>
				</ResizeableDrawer>
				<Box
					component="main"
					id={STUDIO_MAIN_CONTENT_ID}
					tabIndex={-1}
					sx={[
						mainLandmarkSx,
						{
							height: '100%',
							width: 'auto',
							// Below sm the drawer overlays, so a stored "open" preference must not push the page.
							marginLeft: !narrow && openSidebar ? `${width}px` : 0
						},
						(theme) => ({
							transition: theme.transitions.create('margin-left', {
								easing: theme.transitions.easing.easeOut,
								duration: theme.transitions.duration.enteringScreen
							}),
							[GLOBAL_APP_REFLOW_QUERY]: {
								marginLeft: 0,
								minWidth: 0,
								maxWidth: '100%'
							}
						})
					]}
				>
					<Suspense
						fallback={
							<>
								<GlobalAppToolbar title={<Skeleton width="140px" />} />
								<Box
									sx={{
										display: 'flex',
										height: '100%'
									}}
								>
									<LoadingState />
								</Box>
							</>
						}
					>
						<Outlet />
					</Suspense>
				</Box>
			</Paper>
		</GlobalAppShellContext.Provider>
	);
}

export default GlobalApp;
