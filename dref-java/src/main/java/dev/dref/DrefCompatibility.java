package dev.dref;

import dev.regl.Range;
import dev.regl.Rule;

import java.math.BigDecimal;
import java.util.*;

/**
 * Compares two {@link DrefDomain} revisions and classifies every structural and contract change as
 * {@link Severity#BREAKING} or {@link Severity#NON_BREAKING} (DRef 1.1.0 §5.4).
 */
public final class DrefCompatibility {

    public enum Severity {
        BREAKING,
        NON_BREAKING
    }

    public record Change(
        Severity severity,
        String model,
        String property,
        String code,
        String message
    ) {}

    private DrefCompatibility() {}

    public static List<Change> diff(DrefDomain before, DrefDomain after) {
        List<Change> changes = new ArrayList<>();
        Map<String, DomainModel> beforeModels = indexModels(before);
        Map<String, DomainModel> afterModels = indexModels(after);

        for (DomainModel bm : beforeModels.values()) {
            DomainModel am = afterModels.get(bm.name());
            if (am == null) {
                changes.add(new Change(Severity.BREAKING, bm.name(), null, "modelRemoved",
                        "Model '" + bm.name() + "' was removed."));
                continue;
            }
            diffModel(bm, am, changes);
        }
        for (DomainModel am : afterModels.values()) {
            if (!beforeModels.containsKey(am.name())) {
                changes.add(new Change(Severity.NON_BREAKING, am.name(), null, "modelAdded",
                        "Model '" + am.name() + "' was added."));
            }
        }
        return List.copyOf(changes);
    }

    public static boolean isCompatible(List<Change> changes) {
        return changes.stream().noneMatch(c -> c.severity() == Severity.BREAKING);
    }

    private static Map<String, DomainModel> indexModels(DrefDomain domain) {
        Map<String, DomainModel> map = new LinkedHashMap<>();
        if (domain != null) {
            for (DomainModel m : domain.models()) {
                if (m.name() != null) map.put(m.name(), m);
            }
        }
        return map;
    }

    private static void diffModel(DomainModel before, DomainModel after, List<Change> changes) {
        String m = before.name();
        if (!Objects.equals(before.scope(), after.scope())) {
            changes.add(new Change(Severity.BREAKING, m, null, "modelScopeChanged",
                    "Model '" + m + "' scope changed from '" + before.scope() + "' to '" + after.scope() + "'."));
        }
        if (before.authority() != after.authority()) {
            changes.add(new Change(Severity.BREAKING, m, null, "modelAuthorityChanged",
                    "Model '" + m + "' authority changed from '" + before.authority().getValue()
                            + "' to '" + after.authority().getValue() + "'."));
        }
        diffTtl(m, before.ttl(), after.ttl(), changes);
        diffCount(m, before.count(), after.count(), changes);
        if (before.deprecated() != after.deprecated()) {
            changes.add(new Change(Severity.NON_BREAKING, m, null,
                    after.deprecated() ? "modelDeprecated" : "modelUndeprecated",
                    after.deprecated() ? "Model '" + m + "' was marked deprecated." : "Model '" + m + "' deprecation was removed."));
        }
        if (!Objects.equals(blankToNull(before.display()), blankToNull(after.display()))) {
            changes.add(new Change(Severity.NON_BREAKING, m, null, "modelDisplayChanged",
                    "Model '" + m + "' display template changed."));
        }
        if (!Objects.equals(blankToNull(before.description()), blankToNull(after.description()))) {
            changes.add(new Change(Severity.NON_BREAKING, m, null, "modelDescriptionChanged",
                    "Model '" + m + "' description changed."));
        }

        diffMappings(m, before.mapsFrom(), after.mapsFrom(), changes);
        diffProperties(before, after, changes);
    }

    private static void diffTtl(String m, String beforeTtl, String afterTtl, List<Change> changes) {
        Long b = parseTtlSafe(beforeTtl);
        Long a = parseTtlSafe(afterTtl);
        if (Objects.equals(b, a)) return;
        if (a != null && (b == null || a < b)) {
            changes.add(new Change(Severity.BREAKING, m, null, "ttlShortened",
                    "Model '" + m + "' ttl shortened from " + (beforeTtl == null ? "none" : beforeTtl)
                            + " to " + afterTtl + "."));
        } else {
            changes.add(new Change(Severity.NON_BREAKING, m, null, "ttlLengthened",
                    "Model '" + m + "' ttl lengthened from " + beforeTtl
                            + " to " + (afterTtl == null ? "none" : afterTtl) + "."));
        }
    }

    private static void diffCount(String m, Range before, Range after, List<Change> changes) {
        Integer bMin = before != null ? before.min() : null;
        Integer aMin = after != null ? after.min() : null;
        if (!Objects.equals(bMin, aMin)) {
            if (aMin != null && (bMin == null || aMin > bMin)) {
                changes.add(new Change(Severity.BREAKING, m, null, "countMinRaised",
                        "Model '" + m + "' count.min raised from " + bMin + " to " + aMin + "."));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, null, "countMinLowered",
                        "Model '" + m + "' count.min lowered from " + bMin + " to " + aMin + "."));
            }
        }
        Integer bMax = before != null ? before.max() : null;
        Integer aMax = after != null ? after.max() : null;
        if (!Objects.equals(bMax, aMax)) {
            if (aMax != null && (bMax == null || aMax < bMax)) {
                changes.add(new Change(Severity.BREAKING, m, null, "countMaxLowered",
                        "Model '" + m + "' count.max lowered from " + bMax + " to " + aMax + "."));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, null, "countMaxRaised",
                        "Model '" + m + "' count.max raised from " + bMax + " to " + aMax + "."));
            }
        }
    }

    private static void diffMappings(String m, List<MappingDefinition> before, List<MappingDefinition> after,
                                     List<Change> changes) {
        Set<String> bNames = new LinkedHashSet<>();
        for (MappingDefinition d : before) bNames.add(d.name());
        Set<String> aNames = new LinkedHashSet<>();
        for (MappingDefinition d : after) aNames.add(d.name());
        for (String name : bNames) {
            if (!aNames.contains(name)) {
                changes.add(new Change(Severity.BREAKING, m, null, "mappingRemoved",
                        "Mapping '" + name + "' was removed from model '" + m + "'."));
            }
        }
        for (String name : aNames) {
            if (!bNames.contains(name)) {
                changes.add(new Change(Severity.NON_BREAKING, m, null, "mappingAdded",
                        "Mapping '" + name + "' was added to model '" + m + "'."));
            }
        }
    }

    private static void diffProperties(DomainModel before, DomainModel after, List<Change> changes) {
        String m = before.name();
        Map<String, Property> bProps = new LinkedHashMap<>();
        for (Property p : before.properties()) bProps.put(p.name(), p);
        Map<String, Property> aProps = new LinkedHashMap<>();
        for (Property p : after.properties()) aProps.put(p.name(), p);

        for (Property bp : bProps.values()) {
            Property ap = aProps.get(bp.name());
            if (ap == null) {
                changes.add(new Change(Severity.BREAKING, m, bp.name(), "propertyRemoved",
                        "Property '" + m + "." + bp.name() + "' was removed."));
                continue;
            }
            diffProperty(before, after, bp, ap, changes);
        }
        for (Property ap : aProps.values()) {
            if (!bProps.containsKey(ap.name())) {
                if (ap.required()) {
                    changes.add(new Change(Severity.BREAKING, m, ap.name(), "requiredPropertyAdded",
                            "Required property '" + m + "." + ap.name() + "' was added."));
                } else {
                    changes.add(new Change(Severity.NON_BREAKING, m, ap.name(), "propertyAdded",
                            "Optional property '" + m + "." + ap.name() + "' was added."));
                }
            }
        }
    }

    private static void diffProperty(DomainModel bm, DomainModel am, Property bp, Property ap, List<Change> changes) {
        String m = bm.name();
        String p = bp.name();
        if (bp.type() != ap.type()) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyTypeChanged",
                    "Property '" + m + "." + p + "' type changed from " + bp.type() + " to " + ap.type() + "."));
        }
        if (!Objects.equals(bp.referenceModelName(), ap.referenceModelName())) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyReferenceChanged",
                    "Property '" + m + "." + p + "' reference target changed from '"
                            + bp.referenceModelName() + "' to '" + ap.referenceModelName() + "'."));
        }
        if (bp.list() != ap.list()) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyListChanged",
                    "Property '" + m + "." + p + "' list flag changed from " + bp.list() + " to " + ap.list() + "."));
        }
        if (bp.key() != ap.key()) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyKeyChanged",
                    "Property '" + m + "." + p + "' key flag changed from " + bp.key() + " to " + ap.key() + "."));
        }
        if (bp.required() != ap.required()) {
            changes.add(new Change(ap.required() ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    ap.required() ? "propertyMadeRequired" : "propertyMadeOptional",
                    "Property '" + m + "." + p + "' became " + (ap.required() ? "required." : "optional.")));
        }
        if (bp.isImmutable() != ap.isImmutable()) {
            changes.add(new Change(ap.isImmutable() ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    ap.isImmutable() ? "propertyMadeImmutable" : "propertyMadeMutable",
                    "Property '" + m + "." + p + "' became " + (ap.isImmutable() ? "immutable." : "mutable.")));
        }
        ModelAuthority bAuth = bp.authority() != null ? bp.authority() : bm.authority();
        ModelAuthority aAuth = ap.authority() != null ? ap.authority() : am.authority();
        if (bAuth != aAuth) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyAuthorityChanged",
                    "Property '" + m + "." + p + "' effective authority changed from '"
                            + bAuth.getValue() + "' to '" + aAuth.getValue() + "'."));
        }
        Sensitivity bSens = bp.effectiveSensitivity();
        Sensitivity aSens = ap.effectiveSensitivity();
        if (bSens != aSens) {
            changes.add(new Change(aSens.isStricterThan(bSens) ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    aSens.isStricterThan(bSens) ? "sensitivityTightened" : "sensitivityRelaxed",
                    "Property '" + m + "." + p + "' sensitivity changed from '"
                            + bSens.getValue() + "' to '" + aSens.getValue() + "'."));
        }
        if (bp.deprecated() != ap.deprecated()) {
            changes.add(new Change(Severity.NON_BREAKING, m, p,
                    ap.deprecated() ? "propertyDeprecated" : "propertyUndeprecated",
                    "Property '" + m + "." + p + "' " + (ap.deprecated() ? "was marked deprecated." : "deprecation was removed.")));
        }
        if (!Objects.equals(blankToNull(bp.unit()), blankToNull(ap.unit()))) {
            changes.add(new Change(Severity.NON_BREAKING, m, p, "propertyUnitChanged",
                    "Property '" + m + "." + p + "' unit changed."));
        }
        diffRelation(m, p, bp.relation(), ap.relation(), changes);
        diffRules(m, p, bp.rules(), ap.rules(), changes);
    }

    private static void diffRelation(String m, String p, PropertyRelation before, PropertyRelation after,
                                     List<Change> changes) {
        String bAs = before != null ? before.as() : null;
        String aAs = after != null ? after.as() : null;
        if (!Objects.equals(bAs, aAs)) {
            if (bAs != null) {
                changes.add(new Change(Severity.BREAKING, m, p, aAs == null ? "relationRemoved" : "relationRenamed",
                        "Relation '" + bAs + "' on '" + m + "." + p + "' was "
                                + (aAs == null ? "removed." : "renamed to '" + aAs + "'.")));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, p, "relationAdded",
                        "Relation '" + aAs + "' was added to '" + m + "." + p + "'."));
            }
        }
        String bInv = before != null ? before.inverse() : null;
        String aInv = after != null ? after.inverse() : null;
        if (!Objects.equals(bInv, aInv)) {
            if (bInv != null) {
                changes.add(new Change(Severity.BREAKING, m, p, aInv == null ? "inverseRelationRemoved" : "inverseRelationRenamed",
                        "Inverse relation '" + bInv + "' on '" + m + "." + p + "' was "
                                + (aInv == null ? "removed." : "renamed to '" + aInv + "'.")));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, p, "inverseRelationAdded",
                        "Inverse relation '" + aInv + "' was added to '" + m + "." + p + "'."));
            }
        }
    }

    private static void diffRules(String m, String p, List<Rule> before, List<Rule> after, List<Change> changes) {
        Map<String, List<Rule>> bByCode = groupRules(before);
        Map<String, List<Rule>> aByCode = groupRules(after);
        Set<String> allCodes = new LinkedHashSet<>(bByCode.keySet());
        allCodes.addAll(aByCode.keySet());

        for (String code : allCodes) {
            List<Rule> br = bByCode.getOrDefault(code, List.of());
            List<Rule> ar = aByCode.getOrDefault(code, List.of());
            if (br.size() == 1 && ar.size() == 1) {
                diffSingleRule(m, p, br.get(0), ar.get(0), changes);
                continue;
            }
            for (Rule r : ar) {
                if (!containsEquivalentRule(br, r)) {
                    boolean breaking = !r.warnOnly();
                    changes.add(new Change(breaking ? Severity.BREAKING : Severity.NON_BREAKING, m, p, "ruleAdded",
                            "Rule '" + code + "' was added to '" + m + "." + p + "'."));
                }
            }
            for (Rule r : br) {
                if (!containsEquivalentRule(ar, r)) {
                    changes.add(new Change(Severity.NON_BREAKING, m, p, "ruleRemoved",
                            "Rule '" + code + "' was removed from '" + m + "." + p + "'."));
                }
            }
        }
    }

    private static void diffSingleRule(String m, String p, Rule b, Rule a, List<Change> changes) {
        String code = b.code();
        if (b.warnOnly() != a.warnOnly()) {
            changes.add(new Change(!a.warnOnly() ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    !a.warnOnly() ? "rulePromotedToError" : "ruleDemotedToWarn",
                    "Rule '" + code + "' on '" + m + "." + p + "' severity changed to "
                            + (a.warnOnly() ? "warn." : "error.")));
        }
        if (DrefValidator.valuesEqual(b.value(), a.value())) return;
        if (a.warnOnly()) {
            changes.add(new Change(Severity.NON_BREAKING, m, p, "ruleChanged",
                    "Warning rule '" + code + "' on '" + m + "." + p + "' changed."));
            return;
        }
        Boolean tightened = isParamTightened(code, b.value(), a.value());
        if (Boolean.FALSE.equals(tightened)) {
            changes.add(new Change(Severity.NON_BREAKING, m, p, "ruleRelaxed",
                    "Rule '" + code + "' on '" + m + "." + p + "' was relaxed."));
        } else {
            changes.add(new Change(Severity.BREAKING, m, p, "ruleTightened",
                    "Rule '" + code + "' on '" + m + "." + p + "' was tightened or changed."));
        }
    }

    /** Returns {@code Boolean.TRUE} if strictly tighter, {@code Boolean.FALSE} if relaxed, or {@code null} if unknown. */
    private static Boolean isParamTightened(String code, Object b, Object a) {
        if ("enum".equals(code) && b instanceof List<?> bl && a instanceof List<?> al) {
            Set<String> bs = new HashSet<>();
            for (Object o : bl) bs.add(String.valueOf(o));
            Set<String> as = new HashSet<>();
            for (Object o : al) as.add(String.valueOf(o));
            return as.containsAll(bs) ? Boolean.FALSE : Boolean.TRUE;
        }
        if (b instanceof Number bn && a instanceof Number an) {
            int cmp = toDecimal(an).compareTo(toDecimal(bn));
            return switch (code) {
                case "maxLength", "lessThan", "lessThanOrEqual" -> cmp < 0 ? Boolean.TRUE : Boolean.FALSE;
                case "minLength", "greaterThan", "greaterThanOrEqual" -> cmp > 0 ? Boolean.TRUE : Boolean.FALSE;
                default -> null;
            };
        }
        if (b instanceof Range br && a instanceof Range ar) {
            boolean minRaised = ar.min() != null && (br.min() == null || ar.min() > br.min());
            boolean maxLowered = ar.max() != null && (br.max() == null || ar.max() < br.max());
            return (minRaised || maxLowered) ? Boolean.TRUE : Boolean.FALSE;
        }
        if (b instanceof String bs && a instanceof String as) {
            return switch (code) {
                case "before" -> as.compareTo(bs) < 0 ? Boolean.TRUE : Boolean.FALSE;
                case "after" -> as.compareTo(bs) > 0 ? Boolean.TRUE : Boolean.FALSE;
                default -> null;
            };
        }
        return null;
    }

    private static Map<String, List<Rule>> groupRules(List<Rule> rules) {
        Map<String, List<Rule>> out = new LinkedHashMap<>();
        for (Rule r : rules) {
            out.computeIfAbsent(r.code(), k -> new ArrayList<>()).add(r);
        }
        return out;
    }

    private static boolean containsEquivalentRule(List<Rule> list, Rule target) {
        for (Rule r : list) {
            if (r.code().equals(target.code()) && r.warnOnly() == target.warnOnly()
                    && DrefValidator.valuesEqual(r.value(), target.value())) {
                return true;
            }
        }
        return false;
    }

    private static BigDecimal toDecimal(Number n) {
        if (n instanceof BigDecimal bd) return bd;
        if (n instanceof Byte || n instanceof Short || n instanceof Integer || n instanceof Long) {
            return BigDecimal.valueOf(n.longValue());
        }
        return BigDecimal.valueOf(n.doubleValue());
    }

    private static Long parseTtlSafe(String ttl) {
        if (ttl == null || ttl.isBlank() || !DrefDuration.isValid(ttl)) return null;
        return DrefDuration.parseSeconds(ttl);
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
