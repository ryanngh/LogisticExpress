package com.ryan.logisticexpress.auth.exceptions;

import com.ryan.logisticexpress.common.exception.BaseException;
import org.springframework.http.HttpStatus;

public class TooManyLoginAttemptsException extends BaseException {

    private final long retryAfterSeconds;

    public TooManyLoginAttemptsException(String message) {
        this(message, 0L);
    }

    public TooManyLoginAttemptsException(String message, long retryAfterSeconds) {
        super(HttpStatus.TOO_MANY_REQUESTS, "TOO_MANY_LOGIN_ATTEMPTS", message);
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public long getRetryAfterSeconds() {
        return retryAfterSeconds;
    }
}
