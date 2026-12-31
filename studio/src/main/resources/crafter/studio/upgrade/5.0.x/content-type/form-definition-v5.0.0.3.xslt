<?xml version="1.0" encoding="UTF-8"?>
<!--
  ~ Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
  ~
  ~ This program is free software: you can redistribute it and/or modify
  ~ it under the terms of the GNU General Public License version 3 as published by
  ~ the Free Software Foundation.
  ~
  ~ This program is distributed in the hope that it will be useful,
  ~ but WITHOUT ANY WARRANTY; without even the implied warranty of
  ~ MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  ~ GNU General Public License for more details.
  ~
  ~ You should have received a copy of the GNU General Public License
  ~ along with this program.  If not, see <http://www.gnu.org/licenses/>.
  -->

<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="2.0">

	<!-- to keep the right formatting -->
	<xsl:output method="xml" indent="yes" cdata-section-elements="${cdataElements}"/>
	<xsl:strip-space elements="*"/>

	<!-- copy all elements -->
	<xsl:template match="node() | @*">
		<!-- insert line breaks before comments -->
		<xsl:if test="self::comment()">
			<xsl:text>&#10;</xsl:text>
		</xsl:if>
		<xsl:copy>
			<xsl:apply-templates select="node() | @*"/>
		</xsl:copy>
		<!-- insert line breaks after comments -->
		<xsl:if test="self::comment()">
			<xsl:text>&#10;</xsl:text>
		</xsl:if>
	</xsl:template>

	<!-- Rename baseRepositoryPath => baseRepoPath in components datasources -->
	<xsl:template match="/form/datasources/datasource[normalize-space(type) = 'components']/properties/property/name[normalize-space(.) = 'baseRepositoryPath']">
		<xsl:choose>
			<!-- Drop the legacy property when the datasource already has baseRepoPath -->
			<xsl:when test="parent::property/parent::properties/property/name[normalize-space(.) = 'baseRepoPath']"/>
			<xsl:otherwise>
				<xsl:element name="name">
					<xsl:text>baseRepoPath</xsl:text>
				</xsl:element>
			</xsl:otherwise>
		</xsl:choose>
	</xsl:template>

	<!-- Drop the legacy property element together with its name -->
	<xsl:template match="/form/datasources/datasource[normalize-space(type) = 'components']/properties/property[normalize-space(name) = 'baseRepositoryPath'][../property/name[normalize-space(.) = 'baseRepoPath']]"/>

</xsl:stylesheet>
