FROM python:3.9-slim-buster

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY src/ /app/src
COPY config/ /app/config
COPY main.py /app

CMD ["python", "main.py"]  # Or your entry point script