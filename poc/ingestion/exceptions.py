"""Typed exceptions for document ingestion validation and processing."""


class IngestionError(Exception):
    """Base error carrying an HTTP status code and machine-readable error code."""

    def __init__(self, message: str, *, status_code: int = 400, code: str = "INGESTION_ERROR") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


class UnsupportedFileTypeError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=415, code="UNSUPPORTED_FILE_TYPE")


class FileTooLargeError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=413, code="FILE_TOO_LARGE")


class EmptyFileError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=400, code="EMPTY_FILE")


class CorruptedDocumentError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=400, code="CORRUPTED_DOCUMENT")


class ScannedPdfError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=422, code="OCR_NOT_SUPPORTED")


class EmptyContentError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=422, code="EMPTY_EXTRACTED_TEXT")


class InvalidChunkConfigError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=400, code="INVALID_CHUNK_CONFIG")


class EmbeddingValidationError(IngestionError):
    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=500, code="EMBEDDING_VALIDATION_ERROR")


class ResourceLimitExceededError(IngestionError):
    def __init__(self, message: str, *, code: str = "RESOURCE_LIMIT_EXCEEDED") -> None:
        super().__init__(message, status_code=413, code=code)
