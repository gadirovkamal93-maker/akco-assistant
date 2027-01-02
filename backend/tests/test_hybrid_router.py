import unittest

from app.core.router import classify, route
from app.llm.base import ModelVendor


class TestHybridRouter(unittest.TestCase):
    def test_classify_simple_commands(self):
        self.assertEqual(classify("Открой калькулятор"), "simple")
        self.assertEqual(classify("Покажи место на диске"), "simple")
        self.assertEqual(classify("Какая погода в Берлине"), "simple")
        self.assertEqual(classify("Сохрани заметку о встрече"), "simple")

    def test_classify_complex_tasks(self):
        self.assertEqual(classify("Напиши эссе про космос"), "complex")
        self.assertEqual(classify("Объясни как работает квантовый компьютер"), "complex")
        self.assertEqual(classify("Переведи этот текст на английский"), "complex")

    def test_route_simple_to_local_ollama(self):
        decision = route("Открой браузер", ModelVendor.OPENAI, True, None)
        self.assertEqual(decision.vendor, ModelVendor.OLLAMA)
        self.assertTrue(decision.is_local)

    def test_route_complex_to_cloud_when_key(self):
        decision = route("Напиши код на Python", ModelVendor.OPENAI, True, "sk-test")
        # Пользователь явно выбрал OPENAI и есть ключ — уважаем выбор.
        self.assertEqual(decision.vendor, ModelVendor.OPENAI)
        self.assertFalse(decision.is_local)

    def test_route_falls_back_to_ollama_when_no_cloud_key(self):
        decision = route("Сложный вопрос без ключа", ModelVendor.OPENAI, True, None)
        self.assertEqual(decision.vendor, ModelVendor.OLLAMA)
        self.assertTrue(decision.is_local)

    def test_route_no_provider(self):
        decision = route("Привет", ModelVendor.OPENAI, False, None)
        self.assertFalse(decision.is_local)
        self.assertIn("Нет доступных", decision.reason)


if __name__ == "__main__":
    unittest.main()
