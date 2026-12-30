package com.ryan.logisticexpress.common.csv;

import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.regex.Pattern;

public final class CsvExportHelper {

    private static final byte[] UTF8_BOM = new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};
    private static final Pattern PURE_NEGATIVE_NUMBER = Pattern.compile("^-\\d+(\\.\\d+)?$");

    private CsvExportHelper() {
    }

    public static String escapeField(Object value) {
        if (value == null) {
            return "";
        }
        String text = String.valueOf(value);
        if (!(value instanceof Number) && !text.isEmpty()) {
            char first = text.charAt(0);
            boolean formulaTrigger = first == '='
                    || first == '+'
                    || first == '@'
                    || first == '\t'
                    || first == '\r'
                    || (first == '-' && !PURE_NEGATIVE_NUMBER.matcher(text).matches());
            if (formulaTrigger) {
                text = "'" + text;
            }
        }
        boolean mustQuote = text.indexOf(',') >= 0
                || text.indexOf('"') >= 0
                || text.indexOf('\n') >= 0
                || text.indexOf('\r') >= 0;
        if (!mustQuote) {
            return text;
        }
        return "\"" + text.replace("\"", "\"\"") + "\"";
    }

    public static void writeRow(BufferedWriter writer, List<?> fields) throws IOException {
        for (int i = 0; i < fields.size(); i++) {
            if (i > 0) {
                writer.write(',');
            }
            writer.write(escapeField(fields.get(i)));
        }
        writer.write("\r\n");
    }

    // Synchronous byte[] response avoids Servlet ASYNC redispatch conflicts with Spring Security 7
    public static ResponseEntity<byte[]> csvResponse(String filename, CsvWriterCallback callback) {
        String safeName = filename.replaceAll("[^a-zA-Z0-9._-]", "_");
        ByteArrayOutputStream out = new ByteArrayOutputStream(4096);
        try {
            out.write(UTF8_BOM);
            try (BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(out, StandardCharsets.UTF_8))) {
                callback.write(writer);
            }
        } catch (IOException ex) {
            throw new UncheckedIOException("Failed to serialize CSV export: " + safeName, ex);
        }
        byte[] bytes = out.toByteArray();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("text/csv; charset=UTF-8"));
        headers.setContentDisposition(ContentDisposition.attachment().filename(safeName, StandardCharsets.UTF_8).build());
        headers.setContentLength(bytes.length);
        return ResponseEntity.ok().headers(headers).body(bytes);
    }

    @FunctionalInterface
    public interface CsvWriterCallback {
        void write(BufferedWriter writer) throws IOException;
    }
}
