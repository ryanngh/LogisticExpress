package com.ryan.logisticexpress.auth.service;

import jakarta.mail.internet.MimeMessage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponentsBuilder;
import org.thymeleaf.TemplateEngine;
import org.thymeleaf.context.Context;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

@Slf4j
@Service
public class EmailService {

    private final JavaMailSender mailSender;
    private final TemplateEngine templateEngine;
    private final String fromAddress;
    private final String smtpUsername;
    private final String baseUrl;

    @Autowired
    public EmailService(
            @Autowired(required = false) JavaMailSender mailSender,
            @Autowired(required = false) TemplateEngine templateEngine,
            @Value("${app.mail.from:no-reply@logisticexpress.local}") String fromAddress,
            @Value("${spring.mail.username:}") String smtpUsername,
            @Value("${app.base-url:http://localhost:8080}") String baseUrl
    ) {
        this.mailSender = mailSender;
        this.templateEngine = templateEngine;
        this.fromAddress = fromAddress;
        this.smtpUsername = smtpUsername;
        this.baseUrl = baseUrl;
    }

    public void sendVerificationEmail(String toEmail, String fullName, String rawToken) {
        if (!StringUtils.hasText(toEmail) || !StringUtils.hasText(rawToken)) {
            return;
        }
        String verificationUrl = UriComponentsBuilder.fromUriString(baseUrl)
                .path("/verify-email")
                .queryParam("code", rawToken)
                .build()
                .toUriString();

        if (!isSmtpConfigured()) {
            log.info("[MAIL DISABLED] SMTP credentials not configured; skipped verification email");
            return;
        }

        String displayName = StringUtils.hasText(fullName) ? fullName.trim() : "Quý khách";
        String htmlContent = renderVerificationHtml(displayName, verificationUrl);

        try {
            MimeMessage message = mailSender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, false, StandardCharsets.UTF_8.name());
            helper.setFrom(StringUtils.hasText(fromAddress) ? fromAddress : smtpUsername);
            helper.setTo(toEmail.trim());
            helper.setSubject("Xác thực email tài khoản UTE Express");
            helper.setText(htmlContent, true);
            mailSender.send(message);
            log.info("Verification email sent via SMTP");
        } catch (Exception ex) {
            log.error("Failed to send verification email via SMTP: {}", ex.getMessage());
            throw new IllegalStateException("Failed to send verification email", ex);
        }
    }

    private boolean isSmtpConfigured() {
        return mailSender != null
                && StringUtils.hasText(smtpUsername)
                && !smtpUsername.contains("your-email@");
    }

    private String renderVerificationHtml(String fullName, String verificationUrl) {
        if (templateEngine != null) {
            Context context = new Context(Locale.forLanguageTag("vi"));
            context.setVariable("fullName", fullName);
            context.setVariable("verificationUrl", verificationUrl);
            return templateEngine.process("email/verify-email", context);
        }
        return "<p>Chào " + fullName + ", vui lòng xác thực email tại: <a href=\""
                + verificationUrl + "\">Xác thực email</a></p>";
    }
}
