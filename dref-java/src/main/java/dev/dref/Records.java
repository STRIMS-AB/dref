package dev.dref;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Reads a record from what Java holds it in: a map, or an object with getters, record components or public fields.
 * What is checked is the record as JSON would hold it, so that a rule, a comparison and an error mean the same whatever
 * Java made of it.
 */
final class Records {

    private Records() {}

    /**
     * What {@code value} holds by property name, or {@code null} when it is no record: a text, a number, a list, an enum
     * constant, and any other object of Java's own classes.
     */
    static Map<String, Object> read(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> out = new LinkedHashMap<>();
            map.forEach((key, held) -> out.put(String.valueOf(key), held));
            return out;
        }
        return isRecord(value) ? readMembers(value) : null;
    }

    /** Whether {@code value} is read as a record. */
    static boolean isRecord(Object value) {
        return value instanceof Map<?, ?> || value != null && !(value instanceof Enum<?>)
                && !value.getClass().getName().startsWith("java.") && Values.asList(value) == null;
    }

    /**
     * A record in plain values, as its model reads it: each object of an embedded value as a map, and each parsed date
     * as its text in the domain's format. {@code data} stays as it is, and is given back when nothing in it differs.
     */
    static Map<String, Object> plain(DomainModel model, Map<String, Object> data, Formats formats) {
        return plain(model, data, formats == null ? Formats.ISO : formats, Collections.newSetFromMap(new IdentityHashMap<>()));
    }

    /** The value of a property in plain values. */
    static Object plain(Property property, Object value, Formats formats) {
        return plain(property, value, formats == null ? Formats.ISO : formats, Collections.newSetFromMap(new IdentityHashMap<>()));
    }

    /** @param open the objects on the way to {@code data}: Java's can lead back to one another, which JSON's cannot */
    private static Map<String, Object> plain(DomainModel model, Map<String, Object> data, Formats formats, Set<Object> open) {
        Map<String, Object> out = data;
        for (Property property : model.properties()) {
            Object value = data.get(property.name());
            Object plain = plain(property, value, formats, open);
            if (plain == value) continue;
            if (out == data) out = new LinkedHashMap<>(data);
            out.put(property.name(), plain);
        }
        return out;
    }

    private static Object plain(Property property, Object value, Formats formats, Set<Object> open) {
        if (value == null || !property.isEmbeddedValue() && !property.type().isTemporal()) return value;
        List<?> items = property.list() ? Values.asList(value) : null;
        return items == null ? plainElement(property, value, formats, open)
                : items.stream().map(item -> plainElement(property, item, formats, open)).toList();
    }

    private static Object plainElement(Property property, Object value, Formats formats, Set<Object> open) {
        if (!property.isEmbeddedValue()) return formats.written(property.type(), value);
        Map<String, Object> data = read(value);
        DomainModel model = property.embeddedModel();
        if (data == null || model == null) return data == null ? value : data;
        if (!open.add(value)) return value;
        Map<String, Object> plain = plain(model, data, formats, open);
        open.remove(value);
        return plain;
    }

    private static Map<String, Object> readMembers(Object instance) {
        Map<String, Object> values = new LinkedHashMap<>();
        Class<?> type = instance.getClass();

        for (Method method : type.getMethods()) {
            if (Modifier.isStatic(method.getModifiers())
                    || method.getDeclaringClass() == Object.class
                    || method.getParameterCount() != 0
                    || method.getReturnType() == void.class) {
                continue;
            }
            String key = beanName(method, type);
            if (key == null) {
                continue;
            }
            try {
                if (!method.canAccess(instance)) {
                    method.setAccessible(true);
                }
                values.put(key, written(method.invoke(instance)));
            } catch (Exception e) {
                throw new IllegalArgumentException(
                        "Cannot read getter '" + method.getName() + "' on " + type.getName() + ".", e);
            }
        }

        // Public fields as a fallback for members without a getter.
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field field : c.getDeclaredFields()) {
                if (Modifier.isStatic(field.getModifiers()) || !Modifier.isPublic(field.getModifiers())) {
                    continue;
                }
                if (values.containsKey(field.getName())) {
                    continue;
                }
                try {
                    values.put(field.getName(), written(field.get(instance)));
                } catch (Exception e) {
                    throw new IllegalArgumentException(
                            "Cannot read field '" + field.getName() + "' on " + type.getName() + ".", e);
                }
            }
        }

        applyPropertyRenames(type, values);
        return values;
    }

    /** A member as a document holds it: an enum constant is its name and a character a text, in a list too. */
    private static Object written(Object value) {
        if (value instanceof Enum<?> constant) return constant.name();
        if (value instanceof Character character) return character.toString();
        List<?> items = Values.asList(value);
        return items == null ? value : items.stream().map(Records::written).toList();
    }

    /**
     * When a member declares {@code @Property(name = "...")} that renames the
     * property, expose the introspected value under the annotated (model)
     * property name as well.
     */
    private static void applyPropertyRenames(Class<?> type, Map<String, Object> values) {
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field field : c.getDeclaredFields()) {
                renameAlias(values, field.getAnnotation(dev.dref.annotation.Property.class), field.getName());
            }
        }
        for (Method method : type.getMethods()) {
            String bean = beanName(method, type);
            if (bean != null) {
                renameAlias(values, method.getAnnotation(dev.dref.annotation.Property.class), bean);
            }
        }
    }

    private static void renameAlias(Map<String, Object> values, dev.dref.annotation.Property property, String beanKey) {
        if (property == null || property.name().isBlank() || property.name().equals(beanKey)) {
            return;
        }
        if (values.containsKey(beanKey)) {
            values.put(property.name(), values.get(beanKey));
        }
    }

    private static String beanName(Method method, Class<?> type) {
        String name = method.getName();
        if (name.startsWith("get")
                && name.length() > 3
                && Character.isUpperCase(name.charAt(3))) {
            return decapitalize(name.substring(3));
        }
        if (name.startsWith("is")
                && name.length() > 2
                && Character.isUpperCase(name.charAt(2))
                && (method.getReturnType() == boolean.class || method.getReturnType() == Boolean.class)) {
            return decapitalize(name.substring(2));
        }
        if (type.isRecord() && method.getDeclaringClass() == type) {
            for (var component : type.getRecordComponents()) {
                if (component.getName().equals(name) && component.getAccessor().equals(method)) {
                    return name;
                }
            }
        }
        return null;
    }

    private static String decapitalize(String s) {
        return s.isEmpty() ? s : Character.toLowerCase(s.charAt(0)) + s.substring(1);
    }
}
