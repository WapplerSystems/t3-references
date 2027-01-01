<?php

declare(strict_types=1);

namespace wapplersystems\References\Domain\Repository;

use Doctrine\DBAL\ParameterType;
use TYPO3\CMS\Core\Database\ConnectionPool;
use TYPO3\CMS\Core\Database\Query\Restriction\DeletedRestriction;
use TYPO3\CMS\Core\Database\Query\Restriction\HiddenRestriction;
use TYPO3\CMS\Core\Utility\ExtensionManagementUtility;
use TYPO3\CMS\Core\Utility\GeneralUtility;
use TYPO3\CMS\Extbase\Persistence\QueryInterface;
use TYPO3\CMS\Extbase\Persistence\QueryResultInterface;
use TYPO3\CMS\Extbase\Persistence\Repository;

class ReferenceRepository extends Repository
{

    /**
     * @param int[] $categoryUids One selected category uid per filter group (0/empty entries are ignored)
     * @param int[] $presetCategoryUids Categories fixed in the plugin; they narrow the list before the visitor filters
     */
    public function findByFilters(array $categoryUids, ?int $country, array $presetCategoryUids = []): QueryResultInterface
    {
        $query = $this->createQuery();
        $constraints = [];

        // Die festen Kategorien stecken den Rahmen ab, in dem der Besucher dann
        // filtert. Untereinander wirken sie als ODER - "Institute und Schulen"
        // soll die Liste weiten, nicht leeren.
        $preset = [];
        foreach ($presetCategoryUids as $categoryUid) {
            if ($categoryUid) {
                $preset[] = $query->contains('categories', (int)$categoryUid);
            }
        }
        if ($preset !== []) {
            $constraints[] = count($preset) === 1 ? $preset[0] : $query->logicalOr(...$preset);
        }

        foreach ($categoryUids as $categoryUid) {
            if ($categoryUid) {
                $constraints[] = $query->contains('categories', (int)$categoryUid);
            }
        }
        if ($country && ExtensionManagementUtility::isLoaded('static_info_tables')) {
            $constraints[] = $query->equals('country', $country);
        }

        if ($constraints !== []) {
            $query->matching($query->logicalAnd(...$constraints));
        }

        $this->sortieren($query);

        return $query->execute();
    }

    /**
     * References that have a logo set, for the logo slider plugin.
     */
    public function findWithLogo(): QueryResultInterface
    {
        $query = $this->createQuery();
        $query->matching($query->logicalNot($query->equals('logo', null)));

        return $query->execute();
    }

    /**
     * Category groups (top-level categories below the "categories" field's tree root) with their
     * child categories, for building the filter dropdowns - one per group, nothing hardcoded.
     *
     * Only categories of visible references count. Each option also says whether choosing it
     * would still leave at least one reference, given what is selected in the *other* groups,
     * the plugin's fixed categories and the country: a filter offering "Kommune" next to
     * "Magento" when no such project exists only leads to an empty list.
     *
     * @param array<int, int|string> $selectedCategoryUids One selected category uid per group, keyed by group uid
     * @param int[] $presetCategoryUids Categories fixed in the plugin (OR-combined)
     * @return array<int, array{uid: int, title: string, options: array<int, array{uid: int, title: string, available: bool}>}>
     */
    public function findCategoryGroups(array $selectedCategoryUids = [], ?int $country = null, array $presetCategoryUids = []): array
    {
        $startingPoints = (string)($GLOBALS['TCA']['tx_references_domain_model_reference']['columns']['categories']['config']['treeConfig']['startingPoints'] ?? '0');
        $rootUid = (int)explode(',', $startingPoints)[0];

        $queryBuilder = GeneralUtility::makeInstance(ConnectionPool::class)->getQueryBuilderForTable('sys_category');

        // Versteckte Kategorien werden nicht als Filter angeboten. Damit laesst
        // sich eine ganze Achse im Backend abschalten, ohne die Zuordnungen zu
        // verlieren: die Partner-Achse etwa ordnet jede Referenz ihrer Agentur
        // zu - das ist intern nuetzlich, geht aber Besucher nichts an. Ein
        // Haken an der Kategorie "Partner" nimmt die Auswahlliste heraus und
        // laesst die Zuordnungen stehen.
        // Dieselben Einschraenkungen gelten fuer die Referenzen selbst: eine
        // versteckte oder geloeschte Referenz darf keine Option am Leben halten.
        $queryBuilder->getRestrictions()->removeAll()
            ->add(GeneralUtility::makeInstance(DeletedRestriction::class))
            ->add(GeneralUtility::makeInstance(HiddenRestriction::class));

        $rows = $queryBuilder
            ->select('grp.uid AS group_uid', 'grp.title AS group_title', 'child.uid AS uid', 'child.title AS title', 'ref.uid AS reference', 'ref.country AS country')
            ->from('sys_category', 'grp')
            ->join('grp', 'sys_category', 'child', $queryBuilder->expr()->eq('child.parent', $queryBuilder->quoteIdentifier('grp.uid')))
            ->join(
                'child',
                'sys_category_record_mm',
                'mm',
                $queryBuilder->expr()->eq('mm.uid_local', $queryBuilder->quoteIdentifier('child.uid'))
            )
            ->join(
                'mm',
                'tx_references_domain_model_reference',
                'ref',
                $queryBuilder->expr()->eq('ref.uid', $queryBuilder->quoteIdentifier('mm.uid_foreign'))
            )
            ->where(
                $queryBuilder->expr()->eq('grp.parent', $queryBuilder->createNamedParameter($rootUid, ParameterType::INTEGER)),
                $queryBuilder->expr()->eq('mm.tablenames', $queryBuilder->createNamedParameter('tx_references_domain_model_reference')),
                $queryBuilder->expr()->eq('mm.fieldname', $queryBuilder->createNamedParameter('categories'))
            )
            ->orderBy('grp.sorting')
            ->addOrderBy('child.title')
            ->executeQuery()
            ->fetchAllAssociative();

        $groups = [];
        $groupOfCategory = [];
        $categoriesOfReference = [];
        $countryOfReference = [];
        foreach ($rows as $row) {
            $groupUid = (int)$row['group_uid'];
            $categoryUid = (int)$row['uid'];
            $referenceUid = (int)$row['reference'];

            $groups[$groupUid] ??= ['uid' => $groupUid, 'title' => $row['group_title'], 'options' => []];
            $groups[$groupUid]['options'][$categoryUid] ??= ['uid' => $categoryUid, 'title' => $row['title'], 'available' => false];
            $groupOfCategory[$categoryUid] = $groupUid;
            $categoriesOfReference[$referenceUid][$categoryUid] = true;
            $countryOfReference[$referenceUid] = (int)$row['country'];
        }

        $selected = [];
        foreach ($selectedCategoryUids as $groupUid => $categoryUid) {
            if ((int)$categoryUid > 0) {
                $selected[(int)$groupUid] = (int)$categoryUid;
            }
        }
        $preset = array_filter(array_map('intval', $presetCategoryUids));
        $filterByCountry = $country && ExtensionManagementUtility::isLoaded('static_info_tables');

        foreach ($categoriesOfReference as $referenceUid => $categories) {
            if ($preset !== [] && array_intersect_key($categories, array_flip($preset)) === []) {
                continue;
            }
            if ($filterByCountry && $countryOfReference[$referenceUid] !== $country) {
                continue;
            }
            // Eine Option ist waehlbar, wenn es eine Referenz gibt, die sie
            // traegt und zugleich alle Auswahlen der *uebrigen* Gruppen
            // erfuellt. Die eigene Gruppe bleibt aussen vor - sonst liesse
            // sich eine getroffene Wahl nicht mehr gegen eine andere tauschen.
            $unmetGroups = array_keys(array_filter($selected, static fn(int $uid): bool => !isset($categories[$uid])));
            if (count($unmetGroups) > 1) {
                continue;
            }
            foreach ($categories as $categoryUid => $_) {
                $groupUid = $groupOfCategory[$categoryUid];
                if ($unmetGroups === [] || $unmetGroups === [$groupUid]) {
                    $groups[$groupUid]['options'][$categoryUid]['available'] = true;
                }
            }
        }

        // Eine getroffene Wahl bleibt immer sichtbar, auch wenn sie - etwa
        // ueber eine alte Adresse - zu keinem Ergebnis mehr fuehrt. Sonst
        // stuende in der Leiste "Bitte waehlen", waehrend die Liste filtert.
        foreach ($selected as $groupUid => $categoryUid) {
            if (isset($groups[$groupUid]['options'][$categoryUid])) {
                $groups[$groupUid]['options'][$categoryUid]['available'] = true;
            }
        }

        return array_values(array_map(static function (array $group): array {
            $group['options'] = array_values($group['options']);
            return $group;
        }, $groups));
    }

    /**
     * Countries actually assigned to a reference, for populating the country filter dropdown.
     * Returns an empty list if static_info_tables (which provides the static_countries table
     * the country field relies on) is not installed.
     */
    public function findUsedCountries(): array
    {
        if (!ExtensionManagementUtility::isLoaded('static_info_tables')) {
            return [];
        }

        $queryBuilder = GeneralUtility::makeInstance(ConnectionPool::class)->getQueryBuilderForTable('tx_references_domain_model_reference');
        $queryBuilder->getRestrictions()->removeAll()->add(GeneralUtility::makeInstance(DeletedRestriction::class));

        return $queryBuilder
            ->select('sc.uid', 'sc.cn_short_en')
            ->distinct()
            ->from('tx_references_domain_model_reference', 'r')
            ->join('r', 'static_countries', 'sc', $queryBuilder->expr()->eq('sc.uid', $queryBuilder->quoteIdentifier('r.country')))
            ->where($queryBuilder->expr()->gt('r.country', $queryBuilder->createNamedParameter(0, ParameterType::INTEGER)))
            ->orderBy('sc.cn_short_en')
            ->executeQuery()
            ->fetchAllAssociative();
    }

    /**
     * Ohne setOrderings hat die Abfrage kein ORDER BY - dann entscheidet die
     * Datenbank, und die Reihenfolge kann sich zwischen zwei Aufrufen aendern.
     * Deshalb wird sie hier ausdruecklich festgelegt:
     *
     *   priority absteigend - was hervorgehoben werden soll, steht vorn
     *   name aufsteigend    - alles Uebrige alphabetisch, also vorhersehbar
     */
    protected function sortieren(QueryInterface $query): void
    {
        $query->setOrderings([
            'priority' => QueryInterface::ORDER_DESCENDING,
            'name' => QueryInterface::ORDER_ASCENDING,
        ]);
    }
}
