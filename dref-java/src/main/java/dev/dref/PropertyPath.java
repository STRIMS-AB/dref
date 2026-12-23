package dev.dref;

import java.util.ArrayList;
import java.util.List;

/**
 * The way to a property through the embedded values that hold it (specification §3.1.1): {@code address.city} is the
 * property {@code city} of the value in {@code address}.
 *
 * @param names    the name of each property on the way; the path itself when it leads nowhere
 * @param property the property the path names, {@code null} when it leads to none
 * @param open     whether nobody can tell where it leads: it enters a value whose model was never given
 */
record PropertyPath(List<String> names, Property property, boolean open) {

    /**
     * Follows a path from {@code model}. A property whose whole name it is comes first, since a name may hold a dot.
     * It goes on through a property that holds one value, not through a list.
     */
    static PropertyPath of(DomainModel model, String path) {
        PropertyPath nowhere = new PropertyPath(List.of(path), null, false);
        List<String> names = new ArrayList<>();
        DomainModel at = model;
        String rest = path;
        while (at != null) {
            Property whole = at.property(rest);
            int dot = rest.indexOf('.');
            if (whole != null || dot < 0) {
                names.add(rest);
                return whole == null ? nowhere : new PropertyPath(names, whole, false);
            }
            Property holder = at.property(rest.substring(0, dot));
            if (holder == null || !holder.isEmbeddedValue() || holder.list()) return nowhere;
            names.add(holder.name());
            rest = rest.substring(dot + 1);
            if (holder.embeddedModelLookup() == null) {
                names.addAll(List.of(rest.split("\\.")));
                return new PropertyPath(names, null, true);
            }
            at = holder.embeddedModel();
        }
        return nowhere;
    }

    boolean isFound() {
        return property != null;
    }
}
