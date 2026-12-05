// Package email 实现 SMTP 邮件发送（对齐 legacy Email.py）。
package email

import (
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"log"
	"net"
	"net/smtp"
	"strings"
	"sync"
	"time"
)

// Sender SMTP 发件器。
type Sender struct {
	Enabled     bool
	Host        string
	Port        int
	User        string
	Password    string
	FromName    string
	ReceiverAll string

	mu         sync.Mutex
	lastSentAt map[string]time.Time // 同一收件人 1 秒去重
}

// New 创建发件器。
func New(enabled bool, host string, port int, user, pwd, fromName, receiverAll string) *Sender {
	return &Sender{
		Enabled: enabled, Host: host, Port: port, User: user, Password: pwd,
		FromName: fromName, ReceiverAll: receiverAll,
		lastSentAt: map[string]time.Time{},
	}
}

// Send 发送邮件。返回 (success, error)。
func (s *Sender) Send(subject, body string, receivers []string, htmlContent string) (bool, error) {
	if !s.Enabled {
		log.Println("[EMAIL] SMTP 未启用，跳过发送")
		return false, nil
	}
	if s.User == "" || s.Password == "" {
		return false, fmt.Errorf("SMTP 凭据未配置")
	}
	// 收件人去重 + 1s 节流
	s.mu.Lock()
	now := time.Now()
	unique := make([]string, 0, len(receivers))
	for _, r := range receivers {
		r = strings.TrimSpace(r)
		if r == "" {
			continue
		}
		if last, ok := s.lastSentAt[r]; ok && now.Sub(last) < time.Second {
			continue // 去重
		}
		s.lastSentAt[r] = now
		unique = append(unique, r)
	}
	s.mu.Unlock()
	if len(unique) == 0 {
		return true, nil
	}

	from := fmt.Sprintf("%s <%s>", s.FromName, s.User)

	addr := fmt.Sprintf("%s:%d", s.Host, s.Port)
	auth := smtp.PlainAuth("", s.User, s.Password, s.Host)
	// 超时保护：拨号 10s，连接整个会话 30s，避免 SMTP 挂起拖死调用方；失败路径由 defer 统一清理
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	conn, err := tls.DialWithDialer(dialer, "tcp", addr, &tls.Config{ServerName: s.Host})
	if err != nil {
		return false, err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))
	client, err := smtp.NewClient(conn, s.Host)
	if err != nil {
		return false, err
	}
	defer client.Close()
	if err := client.Auth(auth); err != nil {
		return false, err
	}
	// 逐收件人单独发送：避免 To: 头泄露其他收件人邮箱（隐私）
	for _, r := range unique {
		if err := client.Mail(s.User); err != nil {
			return false, err
		}
		if err := client.Rcpt(r); err != nil {
			return false, err
		}
		w, err := client.Data()
		if err != nil {
			return false, err
		}
		msg := buildMIME(from, r, []string{r}, subject, body, htmlContent)
		if _, err := w.Write([]byte(msg)); err != nil {
			return false, err
		}
		if err := w.Close(); err != nil {
			return false, err
		}
		_ = client.Reset()
	}
	log.Printf("[EMAIL] 已发送 %s -> %d 位收件人", subject, len(unique))
	return true, nil
}

func buildMIME(from, to string, receivers []string, subject, plain, htmlContent string) string {
	var sb strings.Builder
	sb.WriteString("From: " + from + "\r\n")
	sb.WriteString("To: " + strings.Join(receivers, ", ") + "\r\n")
	sb.WriteString("Subject: =?UTF-8?B?" + b64(subject) + "?=\r\n")
	sb.WriteString("MIME-Version: 1.0\r\n")
	boundary := "----=_yjforum_" + fmt.Sprintf("%d", time.Now().UnixNano())
	if htmlContent != "" {
		sb.WriteString("Content-Type: multipart/alternative; boundary=\"" + boundary + "\"\r\n\r\n")
		sb.WriteString("--" + boundary + "\r\n")
		sb.WriteString("Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
		sb.WriteString(plain + "\r\n")
		sb.WriteString("--" + boundary + "\r\n")
		sb.WriteString("Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
		sb.WriteString(htmlContent + "\r\n")
		sb.WriteString("--" + boundary + "--\r\n")
	} else {
		sb.WriteString("Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
		sb.WriteString(plain + "\r\n")
	}
	return sb.String()
}

func b64(s string) string {
	return base64.StdEncoding.EncodeToString([]byte(s))
}
