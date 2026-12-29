/*
 * Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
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
package org.craftercms.studio.api.v2.service.config;

import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.craftercms.studio.api.v1.exception.ContentNotFoundException;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v1.exception.security.AuthenticationException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v2.dal.security.NormalizedGroup;
import org.craftercms.studio.api.v2.dal.security.NormalizedRole;
import org.craftercms.studio.api.v2.exception.InvalidParametersException;
import org.craftercms.studio.api.v2.exception.configuration.ConfigurationException;
import org.craftercms.studio.model.config.TranslationConfiguration;
import org.craftercms.studio.model.i18n.Language;
import org.craftercms.studio.model.rest.ConfigurationHistory;
import org.dom4j.Document;
import org.springframework.core.io.Resource;

import java.io.InputStream;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/**
 * Service that helps access different Studio configuration.
 *
 * @author avasquez
 */
public interface ConfigurationService {

	/**
	 * Get role mappings configuration for given site
	 *
	 * @param siteId Site id to use
	 * @return role mappings configuration
	 * @throws ConfigurationException configuration error
	 */
	Map<NormalizedGroup, List<NormalizedRole>> getRoleMappings(String siteId) throws ServiceLayerException;

	/**
	 * Get global role mappings configuration
	 *
	 * @return role mappings configuration
	 * @throws ConfigurationException configuration error
	 */
	Map<NormalizedGroup, List<NormalizedRole>> getGlobalRoleMappings() throws ServiceLayerException;

	/**
	 * Get configuration as string for given parameters
	 *
	 * @param siteId      site id to use
	 * @param module      CrafterCMS module
	 * @param path        path of configuration file
	 * @param environment environment to use. if empty using default
	 * @return String content of configuration file
	 * @throws ServiceLayerException if there is any issue reading the file from the repository
	 */
	String getConfigurationAsString(String siteId, String module, String path, String environment) throws ServiceLayerException;

	/**
	 * Get configuration as DOM document for given parameters
	 *
	 * @param siteId      site id to use
	 * @param module      CrafterCMS module
	 * @param path        path of configuration file
	 * @param environment environment to use. if empty using default
	 * @return DOM document representing configuration file
	 * @throws ServiceLayerException if there is any error loading the configuration
	 */
	Document getConfigurationAsDocument(String siteId, String module, String path, String environment)
		throws ServiceLayerException;

	/**
	 * Reads a configuration file using Apache Commons Configuration
	 *
	 * @param siteId the id of the site
	 * @param path   the path of the file
	 * @return the configuration object
	 * @throws ConfigurationException if there is any error reading or parsing the file
	 */
	HierarchicalConfiguration<?> getXmlConfiguration(String siteId, String path) throws ConfigurationException;

	/**
	 * Reads a configuration for the current environment, or fallback to the default environment if the file is missing
	 *
	 * @param siteId the id of the site
	 * @param module the module
	 * @param path   the path of the file
	 * @return the configuration object
	 * @throws ConfigurationException if there is any error reading or parsing the file
	 */
	HierarchicalConfiguration<?> getXmlConfiguration(String siteId, String module, String path) throws ConfigurationException;

	/**
	 * Reads a configuration file using Apache Commons Configuration
	 *
	 * @param path the path of the file
	 * @return the configuration object
	 * @throws ConfigurationException if there is any error reading or parsing the file
	 */
	HierarchicalConfiguration<?> getGlobalXmlConfiguration(String path) throws ConfigurationException;

	/**
	 * Get configuration from global repository as Document
	 *
	 * @param path path of the configuration file
	 * @return the Document
	 * @throws ServiceLayerException if there is any error reading the configuration
	 */
	Document getGlobalConfigurationAsDocument(String path) throws ServiceLayerException;

	/**
	 * Get configuration from global repository as String
	 *
	 * @param path path of configuration file
	 * @return String content of configuration file
	 * @throws ContentNotFoundException if there is any issue reading the file from the repository
	 */
	String getGlobalConfigurationAsString(String path) throws ServiceLayerException;

	/**
	 * Write configuration file for given parameters
	 *
	 * @param siteId      site id to use
	 * @param module      CrafterCMS module
	 * @param path        path where to store configuration file
	 * @param environment environment to use. if empty using default
	 * @param content     content of configuration file
	 * @throws ServiceLayerException general service error
	 * @throws UserNotFoundException user not found exception
	 */
	void writeConfiguration(String siteId, String module, String path, String environment, InputStream content)
		throws ServiceLayerException, UserNotFoundException, AuthenticationException;

	/**
	 * Get a file from a plugin, from the folder of one of its {@code type}/{@code name} entries (the 4.x lookup).
	 *
	 * @param siteId   the id of site
	 * @param pluginId the id of the plugin, empty for plugins installed without one
	 * @param type     the type of plugin
	 * @param name     the name of the plugin
	 * @param filename the path and name of the file inside the folder, if empty the folder itself is requested
	 * @return the file as a resource
	 * @throws ContentNotFoundException   if there is any issue reading the file from the repository
	 * @throws InvalidParametersException if the file is not inside the folder of the plugin
	 */
	Resource getPluginFile(String siteId, String pluginId, String type, String name, String filename)
		throws ContentNotFoundException, SiteNotFoundException, InvalidParametersException;

	/**
	 * Get a file from a plugin using its path relative to the root folder of the plugin.
	 *
	 * <p>The root is served, and not only the {@code type}/{@code name} folders, because the entries of a plugin
	 * import by relative path chunks that are shared between them or loaded lazily, and those live outside of the
	 * entry folders. See craftersoftware/craftercms#9656.</p>
	 *
	 * <p>Plugins installed without an id have no root of their own: the folders of all of them are together in the
	 * plugins folder of the site. For those the path must include at least the {@code type}, the {@code name} and
	 * the file.</p>
	 *
	 * <p>The root is derived from a plugin folder pattern that ends with {@code /${type}/${name}}. For any other
	 * pattern only paths in the form {@code <type>/<name>/<file>} can be read.</p>
	 *
	 * <p>Any file under the plugin root is readable, including {@code craftercms-plugin.yaml}, with the same content
	 * read permission that the {@code type}/{@code name} folders already required.</p>
	 *
	 * @param siteId   the id of site
	 * @param pluginId the id of the plugin, empty for plugins installed without one
	 * @param path     the path of the file, relative to the root folder of the plugin
	 * @return the file as a resource
	 * @throws ContentNotFoundException   if there is any issue reading the file from the repository
	 * @throws InvalidParametersException if the path is not inside the folder of the plugin or it can't be mapped to
	 *                                    the plugin folder pattern
	 */
	Resource getPluginFile(String siteId, String pluginId, String path)
		throws ContentNotFoundException, SiteNotFoundException, InvalidParametersException;

	/**
	 * Get configuration history for given parameters
	 *
	 * @param siteId      site id to use
	 * @param module      CrafterCMS module
	 * @param path        path of configuration file
	 * @param environment environment to use. if empty using default
	 * @return configuration history
	 */
	ConfigurationHistory getConfigurationHistory(String siteId, String module, String path, String environment)
		throws ServiceLayerException, UserNotFoundException;

	/**
	 * Write configuration file within global repo
	 *
	 * @param path    path of configuration file
	 * @param content content of configuration file
	 * @throws ServiceLayerException general service error
	 * @throws UserNotFoundException user not found exception
	 */
	void writeGlobalConfiguration(String path, InputStream content) throws ServiceLayerException, UserNotFoundException;

	/**
	 * Get the translation configuration for a given site
	 *
	 * @param siteId the id of the site
	 * @return the translation configuration
	 * @throws ServiceLayerException general service error
	 */
	TranslationConfiguration getTranslationConfiguration(String siteId) throws ServiceLayerException;

	/**
	 * Builds the key for a given file
	 *
	 * @param siteId      the id of the site
	 * @param module      the module of the file
	 * @param path        the path of the file
	 * @param environment the environment of the file
	 * @return the key for the file
	 */
	default String getCacheKey(String siteId, String module, String path, String environment) throws SiteNotFoundException {
		return getCacheKey(siteId, module, path, environment, null);
	}

	/**
	 * Builds the key for a given file
	 *
	 * @param siteId      the id of the site
	 * @param module      the module of the file
	 * @param path        the path of the file
	 * @param environment the environment of the file
	 * @param suffix      the suffix for the cache key
	 * @return the key for the file
	 */
	String getCacheKey(String siteId, String module, String path, String environment, String suffix) throws SiteNotFoundException;

	/**
	 * Invalidates the cache for the given file
	 *
	 * @param siteId the id of the site
	 * @param path   the path of the file
	 */
	void invalidateConfiguration(String siteId, String path) throws SiteNotFoundException;

	/**
	 * Invalidates the cache for the given file
	 *
	 * @param siteId      the id of the site
	 * @param module      the module of the file
	 * @param path        the path of the file
	 * @param environment the environment of the file
	 */
	void invalidateConfiguration(String siteId, String module, String path, String environment) throws SiteNotFoundException;

	/**
	 * Invalidates all objects for a given site
	 *
	 * @param siteId the id of the site
	 */
	void invalidateConfiguration(String siteId);

	/**
	 * Update blob stores configuration to make all blobStores read-only
	 *
	 * @param siteId the id of the site
	 * @throws ServiceLayerException if an error occurs while reading or writing the configuration
	 */
	void makeBlobStoresReadOnly(String siteId) throws ServiceLayerException;

	/**
	 * Get the groups associated with a site. The site groups are the groups
	 * that are mapped to the site roles in role-mappings-config.xml.
	 *
	 * @param siteId the id of the site
	 * @return the list of groups
	 * @throws ServiceLayerException if an error occurs while reading the groups
	 */
	List<NormalizedGroup> getSiteGroups(String siteId) throws ServiceLayerException;

	/**
	 * Get the available languages in the system.
	 *
	 * @return the list of available languages
	 */
	Collection<Language> getAvailableLanguages() throws ServiceLayerException;
}
